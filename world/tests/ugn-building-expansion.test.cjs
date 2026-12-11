const test=require('node:test'),assert=require('node:assert/strict');
const {mkdtemp,readFile,writeFile,rm}=require('node:fs/promises');
const os=require('node:os'),path=require('node:path');
let pending;
function dependencies(){return pending||=Promise.all([import('../tools/build-building-expansion.mjs'),import('../js/nyc-survey.mjs')]).then(([tool,geo])=>({...tool,...geo}));}
const region={id:'fixture',center:[-73.83,40.76],radius:0};
function ring(lon,lat){return [[lon-.0001,lat-.0001],[lon+.0001,lat-.0001],[lon+.0001,lat+.0001],[lon-.0001,lat+.0001],[lon-.0001,lat-.0001]];}
function feature(fid,center,properties={},geometry){return {type:'Feature',properties:{FID:fid,DOITT_ID:1000+fid,NAME:'Building '+fid,BIN:4000000+fid,
 HEIGHTROOF:100,GROUNDELEV:500,FEAT_CODE:2100,CNSTRCT_YR:1920,LSTMODDATE:1733608913896,LSTSTATYPE:'Constructed',GEOMSOURCE:'Photogrammetric',...properties},
 geometry:geometry||{type:'Polygon',coordinates:[ring(...center)]}};}
async function withSource(features,run,options={}){
 const d=await dependencies(),root=await mkdtemp(path.join(os.tmpdir(),'ugn-building-expansion-'));let metadataCalls=0;
 const fetcher=async address=>{
  const url=new URL(address),params=url.searchParams;
  let data;
  if(!url.pathname.endsWith('/query')){
   metadataCalls++;data={objectIdField:'FID',maxRecordCount:2000,fields:d.BUILDING_FIELDS.map(name=>({name})),
    editingInfo:{lastEditDate:options.changedMetadata&&metadataCalls>1?2:1}};
  }else if(params.get('returnIdsOnly')==='true')data={objectIdFieldName:'FID',objectIds:features.map(f=>f.properties.FID)};
  else{
   assert.equal(params.get('outSR'),'4326');assert.deepEqual(params.get('outFields').split(','),d.BUILDING_FIELDS);
   const ids=params.get('objectIds').split(',').map(Number);
   data={type:'FeatureCollection',features:features.filter(f=>ids.includes(f.properties.FID))};
   if(options.incomplete)data.features=data.features.slice(1);
  }
  return {ok:true,status:200,json:async()=>data};
 };
 try{return await run(d,root,fetcher);}finally{await rm(root,{recursive:true,force:true});}
}

test('six 9×9 geographic regions are canonical and their overlapping cells are deduplicated',async()=>{
 const d=await dependencies(),regions=d.expansionRegions();
 assert.equal(regions.length,6);
 assert.ok(regions.every(r=>r.tiles.length===81));
 for(const r of regions)for(const t of r.tiles)assert.equal(d.tileAt(...t.center).id,t.id);
 const result=d.partitionBuildingFeatures([]);
 assert.equal(result.tiles.size,new Set(regions.flatMap(r=>r.tiles.map(t=>t.id))).size);
 assert.equal(result.counts.emptySourceTiles,result.tiles.size);
 assert.ok([...result.tiles.values()].every(({raw})=>raw.buildingSource.sourceOutcome==='empty'));
});

test('roof height and ground elevation retain distinct source meanings and exact feet-to-metres conversion',async()=>{
 const d=await dependencies(),center=d.tileAt(...region.center).center,source=feature(1,center);
 const result=d.partitionBuildingFeatures([source],{regions:[region]}),raw=[...result.tiles.values()][0].raw,b=raw.buildings[0];
 assert.equal(b.height,30.48,'100-foot roof height is above ground, not 600-foot absolute elevation');
 assert.equal(b.groundElevation,152.4);
 assert.equal(b.id,1001);assert.equal(b.sourceId,1);assert.equal(b.bin,4000001);
 assert.deepEqual(b.sourceProperties,source.properties);
 assert.equal(raw.sourceCounts.buildings,1);
 assert.equal(result.counts.uniqueMeasuredSourceIds,1);
 assert.equal(raw.buildingSource.sourceOutcome,'features');
});

test('zero and null heights keep real footprints while permit placeholders never become building volumes',async()=>{
 const d=await dependencies(),center=d.tileAt(...region.center).center;
 const values=[feature(1,center,{HEIGHTROOF:0}),feature(2,center,{HEIGHTROOF:null}),feature(3,center,{HEIGHTROOF:120,FEAT_CODE:1003})];
 const {tiles,counts}=d.partitionBuildingFeatures(values,{regions:[region]}),raw=[...tiles.values()][0].raw;
 assert.equal(raw.buildings.length,0);assert.equal(raw.missingHeights,2);assert.equal(raw.missingHeightFootprints.length,2);
 assert.ok(raw.missingHeightFootprints.every(b=>b.height===null&&b.polygons.length===1));
 assert.equal(raw.placeholderCount,1);assert.equal(raw.placeholderFootprints[0].reason,'placeholder-footprint');
 assert.equal(raw.placeholderFootprints[0].sourceProperties.HEIGHTROOF,120);
 assert.equal(raw.placeholderFootprints[0].sourceProperties.FEAT_CODE,1003);
 assert.equal(counts.missingHeightPolygons,2);assert.equal(counts.placeholderPolygons,1);
 assert.equal(raw.sourceCounts.buildings,3);
});

test('multipart buildings keep full polygons, holes and one canonical owner per polygon',async()=>{
 const d=await dependencies(),a=d.tileAt(...region.center),b=d.tileAt(a.center[0]+.004,a.center[1]);
 const regions=[region,{id:'neighbor',center:b.center,radius:0}];
 const hole=ring(a.center[0]+.00001,a.center[1]+.00001).map(([lon,lat])=>[a.center[0]+(lon-a.center[0])*.2,a.center[1]+(lat-a.center[1])*.2]);
 const source=feature(7,a.center,{}, {type:'MultiPolygon',coordinates:[[ring(...a.center),hole],[ring(...b.center)]]});
 const result=d.partitionBuildingFeatures([source],{regions});
 assert.equal(result.counts.measuredRecords,2);assert.equal(result.counts.measuredPolygons,2);
 assert.equal(result.counts.uniqueMeasuredSourceIds,1);
 assert.equal(result.tiles.get(a.id).raw.buildings[0].polygons[0].holes.length,1);
 for(const {tile,raw} of result.tiles.values())for(const building of raw.buildings)for(const polygon of building.polygons)
  assert.equal(d.polygonOwner(polygon),tile.id);
 assert.equal(JSON.stringify([...result.tiles]),JSON.stringify([...d.partitionBuildingFeatures([source],{regions}).tiles]));
});

test('baseline cells and stable building IDs remain protected independently when owners move',async()=>{
 const d=await dependencies(),a=d.tileAt(...region.center),b=d.tileAt(a.center[0]+.004,a.center[1]);
 const regions=[region,{id:'neighbor',center:b.center,radius:0}];
 const sources=[feature(1,a.center),feature(2,b.center,{DOITT_ID:9876}),feature(3,b.center)];
 const result=d.partitionBuildingFeatures(sources,{regions,preserveTileIds:[a.id],preserveBuildingIds:new Set(['9876'])});
 assert.equal(result.tiles.has(a.id),false);
 assert.deepEqual(result.tiles.get(b.id).raw.buildings.map(v=>v.sourceId),[3]);
 assert.deepEqual(result.tiles.get(b.id).raw.buildingSource.omittedPreservedBuildings,[{sourceId:2,id:9876}]);
 assert.equal(result.tiles.get(b.id).raw.sourceCounts.buildings,2,'a preserved ID is not falsely reported as an empty source');
 assert.equal(result.counts.polygonsOwnedByPreservedTiles,1);
 assert.equal(result.counts.sourceFeaturesPreservedByIdentity,1);assert.equal(result.counts.polygonsPreservedByIdentity,1);
});

test('invalid source identity, fields, units and geometry cannot silently disappear during packaging',async()=>{
 const d=await dependencies(),center=d.tileAt(...region.center).center,good=feature(1,center);
 assert.throws(()=>d.partitionBuildingFeatures([good,good],{regions:[region]}),/Duplicate source FID/);
 const absent=structuredClone(good);delete absent.properties.FEAT_CODE;
 assert.throws(()=>d.partitionBuildingFeatures([absent],{regions:[region]}),/Missing requested field/);
 assert.throws(()=>d.partitionBuildingFeatures([feature(2,center,{HEIGHTROOF:'100 feet'})],{regions:[region]}),/Numeric feet/);
 const invalid=structuredClone(good);invalid.geometry.coordinates[0][1][0]=NaN;
 assert.throws(()=>d.partitionBuildingFeatures([invalid],{regions:[region]}),/Finite NYC/);
 const open=structuredClone(good);open.geometry.coordinates[0].pop();
 assert.throws(()=>d.partitionBuildingFeatures([open],{regions:[region]}),/ring must close/);
});

test('acquisition verifies complete IDs and unchanged source, and deterministic archives can be rebuilt',async()=>{
 const d=await dependencies(),center=d.tileAt(...region.center).center;
 await withSource([feature(3,center),feature(1,center),feature(2,center,{HEIGHTROOF:0})],async(tool,root,fetcher)=>{
  const config={sourceRoot:root,regions:[region],fetcher,workers:2,batchSize:2,report:()=>{}};
  const first=await tool.fetchBuildingExpansion(config),built=await tool.buildBuildingExpansion({sourceRoot:root});
  assert.equal(first.sourceCount,3);assert.equal(first.sourceIdentityVerifiedAfterFetch,true);
  assert.equal(built.report.counts.measuredPolygons,2);assert.equal(built.report.counts.missingHeightPolygons,1);
  assert.deepEqual(JSON.parse(await readFile(path.join(root,'source-ids.json'),'utf8')),[1,2,3]);
  const again=await tool.fetchBuildingExpansion(config);assert.equal(again.sha256,first.sha256);
  const bytes=await readFile(path.join(root,'building-source.geojson.gz'));bytes[bytes.length-30]^=1;
  await writeFile(path.join(root,'building-source.geojson.gz'),bytes);
  await assert.rejects(tool.buildBuildingExpansion({sourceRoot:root}),/source checksum/);
 });
});

test('truncated or changed official-source responses are rejected without publishing a valid snapshot',async()=>{
 const d=await dependencies(),center=d.tileAt(...region.center).center;
 for(const options of [{incomplete:true},{changedMetadata:true}])await withSource([feature(1,center)],async(tool,root,fetcher)=>{
  await assert.rejects(tool.fetchBuildingExpansion({sourceRoot:root,regions:[region],fetcher,report:()=>{}}));
  await assert.rejects(readFile(path.join(root,'building-source.metadata.json')),{code:'ENOENT'});
 },options);
});
