#!/usr/bin/env node
// Reproducible building-only survey acquisition. Existing detailed cells remain
// owned by their preserved archives; this tool never rewrites those artifacts.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {SOURCES, tileAt, normalizeBuildings, polygonOwner} from '../js/nyc-survey.mjs';

export const BUILDING_SOURCE = SOURCES.buildings.url;
export const BUILDING_FIELDS = Object.freeze(['FID','DOITT_ID','NAME','BIN','HEIGHTROOF','GROUNDELEV',
  'FEAT_CODE','CNSTRCT_YR','LSTMODDATE','LSTSTATYPE','GEOMSOURCE']);
export const BUILDING_REGIONS = Object.freeze([
  {id:'flushing',center:[-73.83,40.76],radius:4},
  {id:'east-175-bronx',center:[-73.90954766944532,40.84651011583574],radius:4},
  {id:'downtown-brooklyn',center:[-73.985,40.6915],radius:4},
  {id:'long-island-city',center:[-73.9435,40.747],radius:4},
  {id:'south-bronx',center:[-73.925,40.826],radius:4},
  {id:'staten-north-shore',center:[-74.076,40.636],radius:4}
]);
export const BUILDING_SEMANTICS = Object.freeze({
  documentation:'https://github.com/CityOfNewYork/nyc-geo-metadata/blob/main/Metadata/Metadata_BuildingFootprints.md',
  height:'HEIGHTROOF is roof height above ground, in feet, not elevation above sea level.',
  ground:'GROUNDELEV is lowest building ground elevation in feet, generally referenced to NAVD88; it is retained separately from height.',
  missingHeight:'Zero or null HEIGHTROOF is unavailable. Preserve source footprints without inventing a volume.',
  identity:'FID identifies the record in this archived service; DOITT_ID is the consistent building key. BIN is not necessarily unique.',
  placeholder:'Feature code 1003 is a permit placeholder, not an accurate building footprint, and is excluded from building volumes.'
});
const ROOT = fileURLToPath(new URL('./data/build71-geography/building-expansion-source/', import.meta.url));
const SOURCE_FILE = 'building-source.geojson.gz', META_FILE = 'building-source.metadata.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = value => Buffer.from(JSON.stringify(value)+'\n');
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

export function expansionRegions(regions = BUILDING_REGIONS) {
  const ids = new Set();
  return regions.map(region => {
    assert.ok(typeof region.id==='string' && /^[a-z0-9-]+$/.test(region.id) && !ids.has(region.id), 'Unique region IDs required');
    ids.add(region.id);
    assert.ok(Array.isArray(region.center) && region.center.length===2, 'Region center required');
    assert.ok(Number.isInteger(region.radius) && region.radius>=0 && region.radius<=12, 'Bounded region radius required');
    const center=tileAt(...region.center); assert.ok(center, 'Region must lie in the canonical city grid');
    const tiles=[];
    for(let dx=-region.radius;dx<=region.radius;dx++)for(let dz=-region.radius;dz<=region.radius;dz++){
      const tile=tileAt(center.center[0]+dx*.004,center.center[1]+dz*.003);
      assert.ok(tile && tileAt(...tile.center)?.id===tile.id, 'Every region cell must be canonical'); tiles.push(tile);
    }
    const bounds=[Math.min(...tiles.map(t=>t.bounds[0])),Math.min(...tiles.map(t=>t.bounds[1])),
      Math.max(...tiles.map(t=>t.bounds[2])),Math.max(...tiles.map(t=>t.bounds[3]))];
    return {...region,center:[...region.center],bounds,tiles};
  });
}

async function request(params,{fetcher=fetch,layer=false}={}) {
  let failure;
  for(let attempt=0;attempt<3;attempt++)try{
    const response=await fetcher(BUILDING_SOURCE+(layer?'':'/query')+'?'+new URLSearchParams(params),
      {signal:AbortSignal.timeout(45000)});
    if(!response.ok)throw Error('Building source HTTP '+response.status);
    const value=await response.json();if(value.error)throw Error(value.error.message||'Building source query failed');
    return value;
  }catch(error){failure=error;if(attempt<2)await new Promise(done=>setTimeout(done,500*(attempt+1)));}
  throw failure;
}
function identityQuery(bounds){return {f:'json',where:'1=1',geometry:bounds.join(','),geometryType:'esriGeometryEnvelope',
  inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnIdsOnly:'true'};}
function checkedIds(value){
  assert.equal(value.objectIdFieldName,'FID','Archived service FID field required');
  assert.ok(Array.isArray(value.objectIds),'Complete source ID response required');
  const ids=value.objectIds.slice().sort((a,b)=>a-b);
  assert.ok(ids.every(id=>Number.isSafeInteger(id)&&id>0)&&new Set(ids).size===ids.length,'Unique positive source FIDs required');
  return ids;
}
function validateSourceFeature(feature){
  assert.ok(feature?.type==='Feature'&&feature.properties&&['Polygon','MultiPolygon'].includes(feature.geometry?.type),
    'Building polygon feature required');
  for(const field of BUILDING_FIELDS)assert.ok(Object.hasOwn(feature.properties,field),'Missing requested field '+field);
  assert.ok(Number.isSafeInteger(feature.properties.FID)&&feature.properties.FID>0,'Valid source FID required');
  for(const field of ['DOITT_ID','BIN','FEAT_CODE'])assert.ok(feature.properties[field]===null||
    Number.isSafeInteger(feature.properties[field]),'Integer identity or feature code required for '+field);
  for(const field of ['HEIGHTROOF','GROUNDELEV'])assert.ok(feature.properties[field]===null||
    (typeof feature.properties[field]==='number'&&Number.isFinite(feature.properties[field])),'Numeric feet or null required for '+field);
  const polygons=feature.geometry.type==='Polygon'?[feature.geometry.coordinates]:feature.geometry.coordinates;
  assert.ok(Array.isArray(polygons)&&polygons.length,'Nonempty polygon list required');
  for(const polygon of polygons){
    assert.ok(Array.isArray(polygon)&&polygon.length,'Polygon rings required');
    for(const ring of polygon){
      assert.ok(Array.isArray(ring)&&ring.length>=4,'Complete polygon ring required');
      for(const p of ring)assert.ok(Array.isArray(p)&&p.length>=2&&p.slice(0,2).every(Number.isFinite)&&
        p[0]>=-75&&p[0]<=-73&&p[1]>=40&&p[1]<=42,'Finite NYC WGS84 polygon coordinates required');
      assert.ok(same(ring[0].slice(0,2),ring.at(-1).slice(0,2)),'GeoJSON polygon ring must close');
    }
  }
}

/** Query the six bounded regions and archive each unique record once. */
export async function fetchBuildingExpansion({sourceRoot,regions=BUILDING_REGIONS,fetcher=fetch,workers=4,batchSize=150,report=console.log}={}){
  assert.ok(sourceRoot,'sourceRoot required');sourceRoot=path.resolve(sourceRoot);
  assert.ok(Number.isInteger(workers)&&workers>=1&&workers<=6,'Bounded fetch concurrency required');
  assert.ok(Number.isInteger(batchSize)&&batchSize>=1&&batchSize<=150,'Bounded source batch size required');
  await mkdir(sourceRoot,{recursive:true});
  const selected=expansionRegions(regions),metadata=await request({f:'json'},{fetcher,layer:true});
  assert.equal(metadata.objectIdField,'FID');assert.ok(metadata.maxRecordCount>=batchSize);
  const fields=new Set(metadata.fields.map(f=>f.name));assert.ok(BUILDING_FIELDS.every(f=>fields.has(f)),'Required building fields unavailable');
  const regionIds=[];
  for(const region of selected){const ids=checkedIds(await request(identityQuery(region.bounds),{fetcher}));regionIds.push(ids);report(region.id+': '+ids.length+' source records');}
  const ids=[...new Set(regionIds.flat())].sort((a,b)=>a-b),batches=[];
  for(let i=0;i<ids.length;i+=batchSize)batches.push(ids.slice(i,i+batchSize));
  const features=new Array(batches.length),cacheKey=sha256(jsonBytes({source:BUILDING_SOURCE,editingInfo:metadata.editingInfo,ids,fields:BUILDING_FIELDS,batchSize}));
  const cacheRoot=path.join(sourceRoot,'fetch-cache-'+cacheKey.slice(0,16));await mkdir(cacheRoot,{recursive:true});
  let next=0,done=0;
  await Promise.all(Array.from({length:workers},async()=>{
    while(next<batches.length){
      const index=next++,expected=batches[index],cached=path.join(cacheRoot,index+'.json.gz');let value;
      try{
        const checkpoint=await readFile(cached),expectedDigest=(await readFile(cached+'.sha256','utf8')).trim();
        assert.equal(sha256(checkpoint),expectedDigest,'Checkpoint checksum');
        value=JSON.parse(gunzipSync(checkpoint,{maxOutputLength:32*1024*1024}));
      }catch{}
      if(!value)value=await request({f:'geojson',objectIds:expected.join(','),outFields:BUILDING_FIELDS.join(','),outSR:'4326',returnGeometry:'true'},{fetcher});
      assert.equal(value.type,'FeatureCollection');assert.ok(Array.isArray(value.features)&&!value.exceededTransferLimit&&!value.properties?.exceededTransferLimit,'Complete source batch required');
      value.features.sort((a,b)=>a.properties.FID-b.properties.FID);
      assert.deepEqual(value.features.map(f=>f.properties.FID),expected,'Returned source identities must exactly match requested FIDs');
      value.features.forEach(validateSourceFeature);features[index]=value.features;
      const checkpoint=gzipSync(jsonBytes(value),{level:9,mtime:0});
      await writeFile(cached,checkpoint);await writeFile(cached+'.sha256',sha256(checkpoint)+'\n');
      if(++done%10===0||done===batches.length)report('Verified building batches '+done+'/'+batches.length);
    }
  }));
  const endingMetadata=await request({f:'json'},{fetcher,layer:true});
  assert.deepEqual(endingMetadata.editingInfo,metadata.editingInfo,'Building source changed during retrieval');
  for(let i=0;i<selected.length;i++)assert.deepEqual(checkedIds(await request(identityQuery(selected[i].bounds),{fetcher})),regionIds[i],'Region source IDs changed during retrieval');
  const collection={type:'FeatureCollection',features:features.flat()},decoded=jsonBytes(collection),compressed=gzipSync(decoded,{level:9,mtime:0});
  const sourceIdsBytes=jsonBytes(ids),regionInventory=selected.map((region,i)=>({id:region.id,center:region.center,radius:region.radius,bounds:region.bounds,
    tiles:region.tiles.map(t=>t.id),sourceCount:regionIds[i].length,sourceIdsSHA256:sha256(jsonBytes(regionIds[i]))}));
  const provenance={schema:1,builder:'build-building-expansion',source:BUILDING_SOURCE,sourceCRS:'EPSG:4326',sourceObjectIdField:'FID',
    fields:BUILDING_FIELDS,sourceCount:ids.length,sourceIdentityVerifiedAfterFetch:true,sourceEditingInfo:metadata.editingInfo,
    fetchedAt:new Date().toISOString(),regions:regionInventory,requestedUniqueTiles:new Set(selected.flatMap(r=>r.tiles.map(t=>t.id))).size,
    file:SOURCE_FILE,bytes:compressed.length,sha256:sha256(compressed),decodedBytes:decoded.length,decodedSHA256:sha256(decoded),
    sourceIds:{file:'source-ids.json',count:ids.length,sha256:sha256(sourceIdsBytes)},semantics:BUILDING_SEMANTICS,
    historicalSourceNote:'This archived service last-edit timestamp is retained; retrieval in 2026 does not imply its footprints were surveyed in 2026.'};
  await writeFile(path.join(sourceRoot,SOURCE_FILE),compressed);await writeFile(path.join(sourceRoot,META_FILE),jsonBytes(provenance));
  await writeFile(path.join(sourceRoot,'source-ids.json'),sourceIdsBytes);await writeFile(path.join(sourceRoot,'service-metadata.json'),jsonBytes(metadata));
  return provenance;
}

/** Distribute measured polygons once by the production ownership rule. */
export function partitionBuildingFeatures(features,{regions=BUILDING_REGIONS,preserveTileIds=[],preserveBuildingIds=[]}={}){
  assert.ok(Array.isArray(features),'Source features required');const selected=expansionRegions(regions),preserved=new Set(preserveTileIds),tiles=new Map();
  const preservedBuildings=new Set([...preserveBuildingIds].map(String));
  for(const region of selected)for(const tile of region.tiles)if(!preserved.has(tile.id)&&!tiles.has(tile.id))tiles.set(tile.id,{tile,raw:{
    bounds:[...tile.bounds],center:[...tile.center],coverage:'buildings-only',buildingCoverageComplete:true,buildings:[],streets:[],
    missingHeights:0,missingHeightRecords:[],missingHeightFootprints:[],placeholderCount:0,placeholderFootprints:[],invalid:0,
    sourceCounts:{buildings:0,streets:0},buildingSource:{kind:'packaged-building-survey',source:BUILDING_SOURCE,sourceCRS:'EPSG:4326',omittedPreservedBuildings:[],
      heightUnits:'metres',originalHeightUnits:'feet',heightMeaning:'height above ground',groundElevationSeparate:true}}});
  const allSelected=new Set(selected.flatMap(r=>r.tiles.map(t=>t.id))),seen=new Set(),ownerKeys=new Set(),excluded=[];
  const counts={sourceFeatures:features.length,selectedTiles:allSelected.size,preservedSelectedTiles:[...allSelected].filter(id=>preserved.has(id)).length,
    generatedTiles:tiles.size,nonemptyTiles:0,emptySourceTiles:0,measuredRecords:0,measuredPolygons:0,missingHeightRecords:0,missingHeightPolygons:0,
    placeholderRecords:0,placeholderPolygons:0,invalidPolygons:0,polygonsOwnedByPreservedTiles:0,polygonsOwnedOutsideSelectedTiles:0,
    sourceFeaturesPreservedByIdentity:0,polygonsPreservedByIdentity:0,uniqueMeasuredSourceIds:0};
  for(const feature of features){
    validateSourceFeature(feature);const fid=feature.properties.FID;assert.ok(!seen.has(fid),'Duplicate source FID');seen.add(fid);
    const normalized=normalizeBuildings([feature]);counts.invalidPolygons+=normalized.invalid;let omittedIdentity=false;
    assert.equal(normalized.invalid,0,'Invalid source polygon must not silently disappear');
    // The shared normalizer retains placeholders separately; assert that it
    // cannot accidentally turn a permit triangle into a measured building.
    if(feature.properties.FEAT_CODE===1003)assert.equal(normalized.buildings.length,0,'Placeholders must not become measured building volumes');
    const lists=[['buildings',normalized.buildings],['missingHeightFootprints',normalized.missingHeightFootprints],
      ['placeholderFootprints',normalized.placeholderFootprints||[]]];
    for(const [kind,records] of lists)for(const record of records){
      const groups=new Map();
      for(let i=0;i<record.polygons.length;i++){
        const polygon=record.polygons[i],owner=polygonOwner(polygon),key=fid+':'+kind+':'+i;
        assert.ok(!ownerKeys.has(key),'Every source polygon is assigned once');ownerKeys.add(key);
        if(preserved.has(owner)){counts.polygonsOwnedByPreservedTiles++;continue;}
        if(!tiles.has(owner)){counts.polygonsOwnedOutsideSelectedTiles++;excluded.push({sourceId:fid,kind,polygon:i,owner});continue;}
        if(preservedBuildings.has(String(record.id))){
          counts.polygonsPreservedByIdentity++;omittedIdentity=true;
          const omissions=tiles.get(owner).raw.buildingSource.omittedPreservedBuildings;
          if(!omissions.some(v=>v.sourceId===record.sourceId))omissions.push({sourceId:record.sourceId,id:record.id});
          continue;
        }
        if(!groups.has(owner))groups.set(owner,[]);groups.get(owner).push(polygon);
      }
      for(const [owner,polygons] of groups){
        const raw=tiles.get(owner).raw,entry={...record,polygons,featureCode:feature.properties.FEAT_CODE,
          sourceProperties:Object.fromEntries(BUILDING_FIELDS.map(field=>[field,feature.properties[field]]))};
        raw[kind].push(entry);
        if(kind==='buildings'){counts.measuredRecords++;counts.measuredPolygons+=polygons.length;}
        else if(kind==='missingHeightFootprints'){
          raw.missingHeightRecords.push({...entry,footprintRetained:true});raw.missingHeights++;
          counts.missingHeightRecords++;counts.missingHeightPolygons+=polygons.length;
        }else{raw.placeholderCount++;counts.placeholderRecords++;counts.placeholderPolygons+=polygons.length;}
      }
    }
    if(omittedIdentity)counts.sourceFeaturesPreservedByIdentity++;
  }
  const ordered=new Map([...tiles].sort(([a],[b])=>a<b?-1:a>b?1:0));
  for(const {raw} of ordered.values()){
    raw.sourceCounts.buildings=new Set([...raw.buildings,...raw.missingHeightFootprints,...raw.placeholderFootprints,
      ...raw.buildingSource.omittedPreservedBuildings].map(b=>b.sourceId)).size;
    raw.buildingSource.sourceOutcome=raw.sourceCounts.buildings?'features':'empty';
    if(!raw.sourceCounts.buildings)raw.buildingSource.emptyMeaning='No retained source polygon is canonically owned by this cell; neighboring cells may own intersecting footprints.';
    if(raw.sourceCounts.buildings)counts.nonemptyTiles++;else counts.emptySourceTiles++;
  }
  counts.uniqueMeasuredSourceIds=new Set([...ordered.values()].flatMap(entry=>entry.raw.buildings.map(b=>b.sourceId))).size;
  return {tiles:ordered,counts,outsideOwnerPolygons:excluded};
}

/** Verify an archived snapshot before supplying normalized expansion cells. */
export async function buildBuildingExpansion({sourceRoot=ROOT,preserveTileIds=[],preserveBuildingIds=[]}={}){
  sourceRoot=path.resolve(sourceRoot);
  const metadataBytes=await readFile(path.join(sourceRoot,META_FILE)),metadata=JSON.parse(metadataBytes);
  assert.equal(metadata.schema,1);assert.equal(metadata.builder,'build-building-expansion');assert.equal(metadata.source,BUILDING_SOURCE);
  assert.equal(metadata.sourceCRS,'EPSG:4326');assert.equal(metadata.sourceIdentityVerifiedAfterFetch,true);
  assert.deepEqual(metadata.fields,BUILDING_FIELDS);assert.deepEqual(metadata.semantics,BUILDING_SEMANTICS);
  assert.equal(metadata.file,SOURCE_FILE);assert.equal(metadata.sourceIds.file,'source-ids.json');
  assert.equal(metadata.sourceIds.count,metadata.sourceCount);
  const compressed=await readFile(path.join(sourceRoot,SOURCE_FILE));
  assert.equal(compressed.length,metadata.bytes,'Pinned building compressed size');assert.equal(sha256(compressed),metadata.sha256,'Pinned building source checksum');
  assert.ok(metadata.decodedBytes>0&&metadata.decodedBytes<=512*1024*1024,'Bounded building source decoded size');
  const decoded=gunzipSync(compressed,{maxOutputLength:metadata.decodedBytes});
  assert.equal(decoded.length,metadata.decodedBytes);assert.equal(sha256(decoded),metadata.decodedSHA256,'Pinned decoded building source checksum');
  const collection=JSON.parse(decoded);assert.equal(collection.type,'FeatureCollection');assert.equal(collection.features.length,metadata.sourceCount);
  const idsBytes=await readFile(path.join(sourceRoot,metadata.sourceIds.file));assert.equal(sha256(idsBytes),metadata.sourceIds.sha256);
  assert.deepEqual(collection.features.map(f=>f.properties.FID),JSON.parse(idsBytes),'Complete archived source inventory');
  const regions=metadata.regions.map(({id,center,radius})=>({id,center,radius}));
  const expected=expansionRegions(regions);for(let i=0;i<expected.length;i++){
    assert.deepEqual(expected[i].bounds,metadata.regions[i].bounds);assert.deepEqual(expected[i].tiles.map(t=>t.id),metadata.regions[i].tiles);
  }
  const result=partitionBuildingFeatures(collection.features,{regions,preserveTileIds,preserveBuildingIds});
  for(const {raw} of result.tiles.values())Object.assign(raw.buildingSource,{sourceSnapshotSHA256:metadata.sha256,sourceIdsSHA256:metadata.sourceIds.sha256,
    sourceEditingInfo:metadata.sourceEditingInfo,fetchedAt:metadata.fetchedAt});
  return {tiles:result.tiles,report:{schema:1,builder:'build-building-expansion',source:{...metadata,metadataSHA256:sha256(metadataBytes)},
    counts:result.counts,outsideOwnerPolygons:result.outsideOwnerPolygons,limitations:[
      'These are bounded packaged regions from the archived source, not complete citywide building coverage.',
      'Footprints and recorded roof heights support prismatic building volumes; facade and roof detail is not surveyed by this dataset.',
      'Unavailable heights remain footprints without invented volume; code1003 placeholders are kept separately and are not accurate architecture.',
      'Existing detailed cells are preserved before expansion data is merged; source grade and DEM alignment remain separate concerns.']}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const [command,sourceRoot]=process.argv.slice(2);assert.ok(['--fetch','--build'].includes(command)&&sourceRoot,'Use --fetch SOURCE_ROOT or --build SOURCE_ROOT');
  (async()=>{if(command==='--fetch')console.log(JSON.stringify(await fetchBuildingExpansion({sourceRoot}),null,2));
    else console.log(JSON.stringify((await buildBuildingExpansion({sourceRoot})).report,null,2));})()
    .catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});
}
