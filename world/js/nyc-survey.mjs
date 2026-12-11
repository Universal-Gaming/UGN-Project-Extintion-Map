import {createOfflineTileReader} from './survey-offline.mjs';
// NYC public GIS adapter. Coordinates are WGS84 longitude/latitude, heights are source feet.
export const SOURCES = Object.freeze({
 buildings: { url:'https://services2.arcgis.com/IsDCghZ73NgoYoz5/ArcGIS/rest/services/NYC_Building_Footprint/FeatureServer/0', fields:'FID,DOITT_ID,NAME,BIN,HEIGHTROOF,GROUNDELEV', id:'FID' },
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
async function request(url,params,fetcher){
 const response=await fetcher(url+'/query?'+new URLSearchParams(params),{signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw Error('GIS HTTP '+response.status);
 const body=await response.json();if(body.error)throw Error(body.error.message||'GIS query failed');return body;
}
export async function fetchFeatures(source,bounds,fetcher=fetch){
 const ids=await request(source.url,{f:'json',where:'1=1',geometry:bounds.join(','),geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects',returnIdsOnly:'true'},fetcher);
 if(!Array.isArray(ids.objectIds))throw Error('Invalid object ID response');
 const unique=[...new Set(ids.objectIds)].sort((a,b)=>a-b);
 if(unique.length>10000)throw Error('Chunk exceeds safety limit; subdivide');
 const features=[];
 for(let i=0;i<unique.length;i+=200){
 const batch=unique.slice(i,i+200);
 const body=await request(source.url,{f:'geojson',objectIds:batch.join(','),outFields:source.fields,outSR:'4326',returnGeometry:'true'},fetcher);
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
 const buildings=[],missingHeightRecords=[],missingHeightFootprints=[];let missingHeights=0,invalid=0;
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
 return {buildings,missingHeights,missingHeightRecords,missingHeightFootprints,invalid};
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
 return {...data,buildings,streets,missingHeightFootprints,missingHeightRecords};
}
