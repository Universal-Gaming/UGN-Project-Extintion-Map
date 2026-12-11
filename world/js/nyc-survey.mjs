import {createOfflineTileReader,sha256Hex} from './survey-offline.mjs';
import {createBuildingResultCache} from './survey-building-cache.mjs';
// NYC public GIS adapter. Coordinates are WGS84 longitude/latitude, heights are source feet.
export const SOURCES = Object.freeze({
 buildings: { url:'https://services2.arcgis.com/IsDCghZ73NgoYoz5/ArcGIS/rest/services/NYC_Building_Footprint/FeatureServer/0', fields:'FID,DOITT_ID,NAME,BIN,HEIGHTROOF,GROUNDELEV,FEAT_CODE', id:'FID' },
 streets: { url:'https://services9.arcgis.com/1MbK4fp7GOXPpnXP/ArcGIS/rest/services/SDE_CSCL_Street_Segments/FeatureServer/5', fields:'OBJECTID,PHYSICALID,ST_NAME,FULL_STREE,ST_LABEL,ST_WIDTH,TRAFDIR,RW_TYPE,FRM_LVL_CO,TO_LVL_CO', id:'OBJECTID' }
});
export const PILOTS=Object.freeze({
 brooklyn:{center:[-73.985,40.6915],bounds:[-73.987,40.690,-73.983,40.693]},
 queens:{center:[-73.9435,40.747],bounds:[-73.9455,40.7455,-73.9415,40.7485]},
 bronx:{center:[-73.925,40.826],bounds:[-73.927,40.8245,-73.923,40.8275]},
 staten:{center:[-74.076,40.636],bounds:[-74.078,40.6345,-74.074,40.6375]},
 manhattan:{center:[-73.938,40.852],bounds:[-73.940,40.8505,-73.936,40.8535]}
});
// Same published affine world frame as boroughs.js LL().
export function toWorld(lon,lat){
 const dl=lon+73.98185,dp=lat-40.75318;
 return {x:-54.351+73845.537*dl-53872.251*dp,z:69.424-40967.61*dl-97106.601*dp};
}
export function toLonLat(x,z){
 const a=73845.537,b=-53872.251,c=-40967.61,d=-97106.601,det=a*d-b*c;
 const u=x+54.351,v=z-69.424;
 return [(d*u-b*v)/det-73.98185,(-c*u+a*v)/det+40.75318];
}
export function inside(point,bounds){return point[0]>=bounds[0]&&point[0]<bounds[2]&&point[1]>=bounds[1]&&point[1]<bounds[3];}
export function feet(v){return v!==null&&v!==''&&Number.isFinite(Number(v))?Number(v)*0.3048:null;}
async function request(url,params,fetcher,signal){
 signal?.throwIfAborted();
 const timeout=AbortSignal.timeout(25000);
 const response=await fetcher(url+'/query?'+new URLSearchParams(params),{signal:signal?AbortSignal.any([signal,timeout]):timeout});
 if(!response.ok)throw Error('GIS HTTP '+response.status);
 const body=await response.json();if(body.error)throw Error(body.error.message||'GIS query failed');return body;
}
export async function fetchFeatures(source,bounds,fetcher=fetch,{signal}={}){
 const ids=await request(source.url,{f:'json',where:'1=1',geometry:bounds.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnIdsOnly:'true'},fetcher,signal);
 if(!Array.isArray(ids.objectIds))throw Error('Invalid object ID response');
 const unique=[...new Set(ids.objectIds)].sort((a,b)=>a-b);
 if(unique.length>10000)throw Error('Chunk exceeds safety limit; subdivide');
 const features=[];
 for(let i=0;i<unique.length;i+=200){
 const batch=unique.slice(i,i+200);
 const body=await request(source.url,{f:'geojson',objectIds:batch.join(','),outFields:source.fields,outSR:'4326',returnGeometry:'true'},fetcher,signal);
 if(body.type!=='FeatureCollection'||!Array.isArray(body.features)||body.features.length!==batch.length||body.exceededTransferLimit||body.properties?.exceededTransferLimit)throw Error('Incomplete GIS feature batch');
 const returned=new Set(body.features.map(f=>String(f.properties?.[source.id]??f.id)));
 if(batch.some(id=>!returned.has(String(id))))throw Error('GIS feature identity mismatch');
 features.push(...body.features);
 }
 return features;
}
function ring(coords){
 if(!Array.isArray(coords)||coords.length<4||coords.some(p=>!Array.isArray(p)||p.length<2||!p.slice(0,2).every(Number.isFinite)))return null;
 const pts=coords.map(([lon,lat])=>toWorld(lon,lat));
 const first=pts[0],last=pts.at(-1);if(first.x===last.x&&first.z===last.z)pts.pop();
 return pts.length>=3?pts:null;
}
export function normalizeBuildings(features){
 const buildings=[],missingHeightRecords=[],missingHeightFootprints=[],placeholderFootprints=[];let missingHeights=0,invalid=0,placeholderCount=0;
 for(const f of features){
 const p=f.properties||{},h=feet(p.HEIGHTROOF),ground=feet(p.GROUNDELEV);
 const missing=h===null||h<=0;
 const identity={id:p.DOITT_ID??p.FID??f.id,sourceId:p.FID??f.id,name:p.NAME??null,bin:p.BIN??null,groundElevation:ground};
 const polys=f.geometry?.type==='Polygon'?[f.geometry.coordinates]:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates:[];
 const polygons=[];
 for(const rings of polys){
 if(!Array.isArray(rings)||!rings.length){invalid++;continue;}
 const outer=ring(rings[0]),holes=rings.slice(1).map(ring);
 if(!outer||holes.some(v=>!v)){invalid++;continue;}
 polygons.push({outer,holes});
 }
 // NYC feature code 1003 represents a placeholder rather than a measured
 // building footprint. Preserve its source geometry for audit, never extrude it.
 if(Number(p.FEAT_CODE)===1003){
 placeholderCount++;
 if(polygons.length)placeholderFootprints.push({...identity,height:null,featureCode:1003,
  reason:'placeholder-footprint',polygons,geometry:f.geometry,sourceCrs:'EPSG:4326',sourceUrl:SOURCES.buildings.url,
  sourceHeight:p.HEIGHTROOF??null,sourceGroundElevation:p.GROUNDELEV??null});
 continue;
 }
 if(missing){
 missingHeights++;
 const reason=h===null?'missing-roof-height':'nonpositive-roof-height';
 missingHeightRecords.push({...identity,reason,footprintRetained:polygons.length>0});
 // Keep the surveyed shape and source geometry for correction/import. It is
 // deliberately separate from the measured-height list the renderer extrudes.
 if(polygons.length)missingHeightFootprints.push({...identity,height:null,reason,polygons,
   geometry:f.geometry,sourceCrs:'EPSG:4326',sourceUrl:SOURCES.buildings.url,
   sourceHeight:p.HEIGHTROOF??null,sourceGroundElevation:p.GROUNDELEV??null});
 continue;
 }
 if(polygons.length)buildings.push({...identity,height:h,polygons});
 }
 return {buildings,missingHeights,missingHeightRecords,missingHeightFootprints,placeholderCount,placeholderFootprints,invalid};
}
export function normalizeStreets(features){
 return features.flatMap(f=>{
 const p=f.properties||{},lines=f.geometry?.type==='LineString'?[f.geometry.coordinates]:f.geometry?.type==='MultiLineString'?f.geometry.coordinates:[];
 return lines.filter(line=>line.length>=2&&line.every(pt=>pt.slice(0,2).every(Number.isFinite))).map(line=>({id:p.PHYSICALID??p.OBJECTID,sourceId:p.OBJECTID??f.id,name:p.FULL_STREE||p.ST_LABEL||p.ST_NAME||null,width:feet(p.ST_WIDTH),direction:p.TRAFDIR??null,roadType:p.RW_TYPE??null,levels:[p.FRM_LVL_CO??null,p.TO_LVL_CO??null],points:line.map(pt=>toWorld(...pt.slice(0,2)))}));
 });
}
// Cache only complete normalized tiles, never failed or partial requests.
// Browser cache storage is optional; tests and private browsing still work.
const CACHE_NAME='ugn-nyc-survey-build71-geography-v1';
const MAX_AGE=7*24*60*60*1000;
async function openCache(){try{return typeof caches==='undefined'?null:await caches.open(CACHE_NAME);}catch{return null;}}
async function cachedPilot(name,fetcher,load){
 if(fetcher!==globalThis.fetch)return load();
 const store=await openCache();
 const key=new URL('./survey-cache/'+name+'.json',import.meta.url).href;
 try{const entry=await store?.match(key);if(entry){const value=await entry.json();if(Date.now()-value.saved<MAX_AGE&&value.data?.buildings?.length&&value.data?.streets?.length)return value.data;await store.delete(key);}}catch{}
 const data=await load();
 try{await store?.put(key,new Response(JSON.stringify({saved:Date.now(),data}),{headers:{'Content-Type':'application/json'}}));}catch{}
 return data;
}
// Keep injected data sources isolated in tests and consumers. Immutable offline
// inputs are tried before the live-source cache, so an older query cannot mask
// newly packaged, hash-verified geography.
const cachesByFetcher=new WeakMap(),offlineByFetcher=new WeakMap();
function memoryCache(fetcher){
 if(!cachesByFetcher.has(fetcher))cachesByFetcher.set(fetcher,new Map());
 return cachesByFetcher.get(fetcher);
}
function offlineReader(fetcher){
 if(!offlineByFetcher.has(fetcher))offlineByFetcher.set(fetcher,createOfflineTileReader({fetcher}));
 return offlineByFetcher.get(fetcher);
}
function liveProvenance(tileId=null){return {kind:'live',tileId,buildings:SOURCES.buildings.url,streets:SOURCES.streets.url,missingHeightFootprintsRetained:true};}
export async function loadPilot(name,fetcher=fetch){
 if(!Object.hasOwn(PILOTS,name))throw Error('Unknown pilot');
 const cache=memoryCache(fetcher);
 if(cache.has(name))return cache.get(name);
 const {bounds,center}=PILOTS[name];
 const pending=(async()=>{
 // Existing Manhattan is the immutable anchor. Its named pilot continues to
 // use its original bounds and live query rather than replacing its geometry.
 if(name!=='manhattan'){
 const tile=tileAt(...center),offline=await offlineReader(fetcher)(tile);
 if(offline)return {...offline,pilot:name,requestedCenter:[...center]};
 }
 return cachedPilot(name,fetcher,()=>Promise.all([fetchFeatures(SOURCES.buildings,bounds,fetcher),fetchFeatures(SOURCES.streets,bounds,fetcher)]).then(([b,s])=>{
 const result={...normalizeBuildings(b),streets:normalizeStreets(s),bounds,center,pilot:name,source:'live',dataSource:liveProvenance(),sourceCounts:{buildings:b.length,streets:s.length}};
 if(!result.buildings.length||!result.streets.length)throw Error('Empty GIS pilot');
 return result;
 }));
 })().catch(e=>{cache.delete(name);throw e;});
 cache.set(name,pending);return pending;
}

// Continuous WGS84 tile grid covering the five boroughs, ~340 x 333 metres.
// These are geographic query bounds, not synthetic street layouts.
export function tileAt(lon,lat){
 if(!Number.isFinite(lon)||!Number.isFinite(lat)||lon< -74.27||lon>= -73.69||lat<40.49||lat>=40.92)return null;
 const ix=Math.floor((Math.round(lon*1e7)+742700000)/40000),iz=Math.floor((Math.round(lat*1e7)-404900000)/30000);
 const x=(-742700000+ix*40000)/1e7,z=(404900000+iz*30000)/1e7;
 return {id:'grid-'+ix+'-'+iz,bounds:[x,z,(-742700000+(ix+1)*40000)/1e7,(404900000+(iz+1)*30000)/1e7],center:[x+0.002,z+0.0015]};
}
// Only normalized, integrity-checked offline input may replace a named live
// pilot with a grid tile. Match both its identity and its geographic extent.
export function canonicalOfflineTile(data){
 const source=data?.dataSource;
 if(data?.source!=='offline'||source?.kind!=='offline'||!Array.isArray(data.center)||data.center.length!==2)return null;
 const tile=tileAt(...data.center);
 if(!tile||source.tileId!==tile.id||!Array.isArray(data.bounds)||data.bounds.length!==4||
  !data.bounds.every((v,i)=>Number.isFinite(v)&&Math.abs(v-tile.bounds[i])<1e-9)||
  !data.center.every((v,i)=>Number.isFinite(v)&&Math.abs(v-tile.center[i])<1e-9))return null;
 return tile;
}
export async function loadTile(tile,fetcher=fetch){
 const canonical=Array.isArray(tile?.center)?tileAt(...tile.center):null;
 if(!canonical||canonical.id!==tile.id||!Array.isArray(tile.bounds)||tile.bounds.length!==4||
    tile.bounds.some((v,i)=>!Number.isFinite(v)||Math.abs(v-canonical.bounds[i])>1e-9)||
    tile.center.length!==2||tile.center.some((v,i)=>!Number.isFinite(v)||Math.abs(v-canonical.center[i])>1e-9))throw Error('Invalid survey grid tile');
 const cache=memoryCache(fetcher);
 if(cache.has(tile.id))return cache.get(tile.id);
 const pending=(async()=>{
 const offline=await offlineReader(fetcher)(canonical);
 if(offline)return offline;
 return cachedPilot(tile.id,fetcher,()=>Promise.all([fetchFeatures(SOURCES.buildings,tile.bounds,fetcher),fetchFeatures(SOURCES.streets,tile.bounds,fetcher)]).then(([b,s])=>{
 const result={...normalizeBuildings(b),streets:normalizeStreets(s),bounds:tile.bounds,center:tile.center,source:'live',dataSource:liveProvenance(tile.id),sourceCounts:{buildings:b.length,streets:s.length}};
 if(!result.buildings.length&&!result.streets.length){const e=Error('Empty survey grid tile');e.code=b.length||s.length?'UNRENDERABLE_TILE':'EMPTY_TILE';e.sourceCounts=result.sourceCounts;e.missingHeightFootprints=result.missingHeightFootprints;throw e;}
 return result;
 }));
 })().catch(e=>{cache.delete(tile.id);throw e;});
 cache.set(tile.id,pending);
 while(cache.size>24)cache.delete(cache.keys().next().value);
 return pending;
}

const buildingCachesByFetcher=new WeakMap();
function buildingCache(fetcher){
 if(!buildingCachesByFetcher.has(fetcher))buildingCachesByFetcher.set(fetcher,
  createBuildingResultCache({storage:fetcher===globalThis.fetch?globalThis.caches:null}));
 return buildingCachesByFetcher.get(fetcher);
}
function checkedBuildingTile(tile){
 const canonical=Array.isArray(tile?.center)?tileAt(...tile.center):null;
 if(!canonical||canonical.id!==tile.id||!Array.isArray(tile.bounds)||tile.bounds.length!==4||
  tile.bounds.some((n,i)=>!Number.isFinite(n)||Math.abs(n-canonical.bounds[i])>1e-9)||
  tile.center.length!==2||tile.center.some((n,i)=>!Number.isFinite(n)||Math.abs(n-canonical.center[i])>1e-9))throw Error('Invalid building enrichment tile');
 return canonical;
}
function validateBuildingFeatures(features){
 const ids=new Set();
 for(const f of features){
 const properties=f.properties||{},id=properties.FID;
 if(!Number.isSafeInteger(id)||id<0||ids.has(id))throw Error('Invalid or duplicate building source identity');
 ids.add(id);
 for(const field of ['FID','DOITT_ID','HEIGHTROOF','GROUNDELEV','FEAT_CODE'])if(!Object.hasOwn(properties,field))throw Error('Missing building source field '+field);
 const polygons=f.geometry?.type==='Polygon'?[f.geometry.coordinates]:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates:null;
 if(!Array.isArray(polygons)||!polygons.length)throw Error('Invalid building source geometry');
 for(const rings of polygons){
 if(!Array.isArray(rings)||!rings.length)throw Error('Invalid building source polygon');
 for(const r of rings){
 if(!Array.isArray(r)||r.length<4||r.some(p=>!Array.isArray(p)||p.length<2||!p.slice(0,2).every(Number.isFinite)||
   p[0]<-75||p[0]>-73||p[1]<40||p[1]>42)||r[0][0]!==r.at(-1)[0]||r[0][1]!==r.at(-1)[1])throw Error('Invalid or open building source ring');
 }
 }
 }
 return [...ids].sort((a,b)=>a-b);
}

export function validateBuildingEnrichment(data,tile){
 const canonical=checkedBuildingTile(tile);
 if(data?.version!==1||data.tileId!==canonical.id||!Array.isArray(data.bounds)||data.bounds.length!==4||
  data.bounds.some((n,i)=>n!==canonical.bounds[i])||!Array.isArray(data.center)||data.center.length!==2||
  data.center.some((n,i)=>n!==canonical.center[i])||data.coverage!=='building-enrichment')throw Error('Building enrichment identity mismatch');
 const source=data.buildingSource,ids=source?.queriedSourceIds;
 if(source?.url!==SOURCES.buildings.url||source.complete!==true||source.kind!=='live'||
  !Array.isArray(ids)||ids.length>10000||ids.some((id,i)=>!Number.isSafeInteger(id)||id<0||(i>0&&id<=ids[i-1]))||
  !/^[a-f0-9]{64}$/.test(source.rawSHA256)||!/^[a-f0-9]{64}$/.test(source.sourceIdsSHA256)||
  source.queryFeatures!==ids.length||data.sourceCounts?.buildings!==ids.length||data.sourceCounts?.streets!==0)throw Error('Invalid building enrichment source accounting');
 const known=new Set(ids),owned=new Set();
 for(const [key,kind] of [['buildings','measured'],['missingHeightFootprints','unmeasured'],['placeholderFootprints','placeholder']]){
 const list=data[key];if(!Array.isArray(list))throw Error('Missing building enrichment geometry list');
 for(const record of list){
 if(!Number.isSafeInteger(record.sourceId)||!known.has(record.sourceId)||owned.has(record.sourceId))throw Error('Invalid owned building identity');
 owned.add(record.sourceId);
 if(kind==='measured'?(!Number.isFinite(record.height)||record.height<=0):record.height!==null)throw Error('Building enrichment cannot invent a height');
 if(kind==='placeholder'&&(record.featureCode!==1003||record.reason!=='placeholder-footprint'))throw Error('Invalid placeholder classification');
 if(!Array.isArray(record.polygons)||!record.polygons.length)throw Error('Missing building enrichment footprint');
 for(const polygon of record.polygons){
 if(!Array.isArray(polygon.outer)||polygon.outer.length<3||!Array.isArray(polygon.holes)||
  [polygon.outer,...polygon.holes].some(r=>!Array.isArray(r)||r.length<3||r.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.z)))||
  polygonOwner(polygon)!==canonical.id)throw Error('Invalid building enrichment polygon ownership');
 }
 }
 }
 const missing=new Set(data.missingHeightFootprints.map(record=>record.sourceId));
 if(!Array.isArray(data.missingHeightRecords)||data.missingHeightRecords.length!==missing.size||
  data.missingHeightRecords.some(record=>!missing.has(record.sourceId))||new Set(data.missingHeightRecords.map(record=>record.sourceId)).size!==missing.size||
  data.missingHeights!==missing.size||data.placeholderCount!==data.placeholderFootprints.length||data.invalid!==0)throw Error('Invalid building enrichment missing-height accounting');
 return data;
}

// Roads are already immutable local data. Enrichment requests only buildings,
// checks the complete source response, then assigns every polygon one owner.
export async function loadBuildingEnrichment(tile,fetcher=fetch,{signal}={}){
 const canonical=checkedBuildingTile(tile);
 return buildingCache(fetcher)(canonical.id,async()=>{
 const features=await fetchFeatures(SOURCES.buildings,canonical.bounds,fetcher,{signal});
 signal?.throwIfAborted();
 const ids=validateBuildingFeatures(features),normalized=normalizeBuildings(features);
 if(normalized.invalid||normalized.buildings.length+normalized.missingHeightRecords.length+normalized.placeholderCount!==features.length)throw Error('Incomplete normalized building source');
 const owned=ownedTileData({...normalized,streets:[]},canonical);
 const missingIds=new Set(owned.missingHeightFootprints.map(record=>record.sourceId));
 const sourceBytes=new TextEncoder().encode(JSON.stringify(features)),idBytes=new TextEncoder().encode(JSON.stringify(ids));
 const [rawSHA256,sourceIdsSHA256]=await Promise.all([sha256Hex(sourceBytes),sha256Hex(idBytes)]);
 const data={version:1,tileId:canonical.id,coverage:'building-enrichment',bounds:[...canonical.bounds],center:[...canonical.center],
  buildings:owned.buildings,missingHeightFootprints:owned.missingHeightFootprints,
  missingHeightRecords:owned.missingHeightRecords.filter(record=>missingIds.has(record.sourceId)),
  placeholderFootprints:owned.placeholderFootprints,placeholderCount:owned.placeholderFootprints.length,
  missingHeights:missingIds.size,invalid:0,sourceCounts:{buildings:features.length,streets:0},
  buildingSource:{kind:'live',url:SOURCES.buildings.url,complete:true,fetchedAt:new Date().toISOString(),queryFeatures:features.length,
   queriedSourceIds:ids,sourceIdsSHA256,rawSHA256,crs:'EPSG:4326',heightUnits:'feet above ground',groundElevationUnits:'feet NAVD88',
   excludedPlaceholderRecords:normalized.placeholderCount,queriedMissingHeights:normalized.missingHeights}};
 return validateBuildingEnrichment(data,canonical);
 },data=>validateBuildingEnrichment(data,canonical),{signal});
}

// Intersects queries deliberately return entire features at tile boundaries.
// Assign every building polygon and road segment a stable geographic owner.
export function polygonOwner(polygon){
 const p=polygon.outer[0];
 return p?tileAt(...toLonLat(p.x,p.z))?.id:null;
}
export function segmentOwner(a,b){
 return tileAt(...toLonLat((a.x+b.x)*.5,(a.z+b.z)*.5))?.id;
}
// Clip street segments to geographic tile bounds to avoid gaps on long crossing roads.
// A shared edge belongs to the tile on its east/north side.
export function clipSegment(a,b,bounds){
 const [x0,y0]=toLonLat(a.x,a.z),[x1,y1]=toLonLat(b.x,b.z);
 const dx=x1-x0,dy=y1-y0;
 if((Math.abs(dx)<1e-10&&Math.abs(x0-bounds[2])<1e-10)||(Math.abs(dy)<1e-10&&Math.abs(y0-bounds[3])<1e-10))return null;
 let lo=0,hi=1;
 for(const [p,q] of [[-dx,x0-bounds[0]],[dx,bounds[2]-x0],[-dy,y0-bounds[1]],[dy,bounds[3]-y0]]){
 if(Math.abs(p)<1e-14){if(q<0)return null;continue;}
 const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
 if(hi-lo<1e-9)return null;
 }
 return [{x:a.x+(b.x-a.x)*lo,z:a.z+(b.z-a.z)*lo},{x:a.x+(b.x-a.x)*hi,z:a.z+(b.z-a.z)*hi}];
}
export function ownedTileData(data,tile){
 const buildings=data.buildings.flatMap(b=>{
 const polygons=b.polygons.filter(p=>polygonOwner(p)===tile.id);
 return polygons.length?[{...b,polygons}]:[];
 });
 const streets=data.streets.flatMap(r=>{
 const pieces=[];let points=[];
 for(let i=1;i<r.points.length;i++){
 const clipped=clipSegment(r.points[i-1],r.points[i],tile.bounds);
 if(!clipped){if(points.length)pieces.push({...r,points});points=[];continue;}
 const [a,b]=clipped,last=points.at(-1);
 if(last&&Math.hypot(last.x-a.x,last.z-a.z)>0.001){pieces.push({...r,points});points=[];}
 if(!points.length)points.push(a);
 points.push(b);
 }
 if(points.length)pieces.push({...r,points});
 return pieces;
 });
 const ownUnmeasured=list=>(list||[]).flatMap(b=>{
 // Older archives retain only identifiers. Preserve that audit metadata;
 // records with geometry must obey the same ownership as measured buildings.
 if(!Array.isArray(b.polygons))return [b];
 const polygons=b.polygons.filter(p=>polygonOwner(p)===tile.id);
 return polygons.length?[{...b,polygons}]:[];
 });
 const missingHeightFootprints=ownUnmeasured(data.missingHeightFootprints);
 const missingHeightRecords=ownUnmeasured(data.missingHeightRecords);
 const placeholderFootprints=ownUnmeasured(data.placeholderFootprints);
 return {...data,buildings,streets,missingHeightFootprints,missingHeightRecords,placeholderFootprints};
}
