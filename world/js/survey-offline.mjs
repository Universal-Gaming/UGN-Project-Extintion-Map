// Versioned, same-origin prebuilt GIS payloads. No GPU allocations occur here.
export const TILE_FORMAT=1;
export const TILE_MAX_COMPRESSED=4*1024*1024;
export const TILE_MAX_DECODED=24*1024*1024;
const finitePoint=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z);
const matches=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>Number.isFinite(v)&&Math.abs(v-b[i])<1e-9);
export function validateTilePayload(payload,tile){
 if(payload?.version!==TILE_FORMAT||payload.id!==tile.id||!matches(payload.bounds,tile.bounds))throw Error('Tile identity mismatch');
 const d=payload.raw;
 if(!d||!matches(d.bounds,tile.bounds)||!matches(d.center,tile.center)||!Array.isArray(d.buildings)||!Array.isArray(d.streets)||!d.sourceCounts)throw Error('Malformed tile');
 if(!Number.isInteger(d.sourceCounts.buildings)||!Number.isInteger(d.sourceCounts.streets)||d.sourceCounts.buildings<d.buildings.length||d.sourceCounts.streets<0)throw Error('Invalid source counts');
 if(!d.buildings.length&&!d.streets.length)throw Error('Empty tile');
 for(const b of d.buildings){
 if(!Number.isFinite(b.height)||b.height<=0||!Array.isArray(b.polygons)||!b.polygons.length)throw Error('Invalid building height or footprint');
 for(const p of b.polygons)if(!Array.isArray(p.outer)||p.outer.length<3||!p.outer.every(finitePoint)||!Array.isArray(p.holes)||p.holes.some(h=>!Array.isArray(h)||h.length<3||!h.every(finitePoint)))throw Error('Invalid polygon');
 }
 for(const r of d.streets)if(!Array.isArray(r.points)||r.points.length<2||!r.points.every(finitePoint)||!Array.isArray(r.levels)||r.levels.length!==2)throw Error('Invalid road geometry');
 return d;
}
export async function sha256Hex(bytes){
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
export function createOfflineTileReader({fetcher=fetch,base=new URL('./survey-tiles/',import.meta.url)}={}){
 let manifest;
 async function getManifest(){
 if(!manifest)manifest=(async()=>{
 const response=await fetcher(new URL('manifest.json',base),{signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Offline tile manifest unavailable');
 const m=await response.json();
 if(m?.version!==TILE_FORMAT||!m.tiles||typeof m.tiles!=='object')throw Error('Invalid tile manifest');
 return m;
 })().catch(e=>{manifest=null;throw e;});
 return manifest;
 }
 return async tile=>{
 const m=await getManifest(),e=m.tiles[tile.id];
 if(!e){if(Array.isArray(m.emptyTiles)&&m.emptyTiles.includes(tile.id)){const error=Error('Confirmed empty prebuilt geographic tile');error.code='EMPTY_TILE';throw error;}if(m.unrenderableTiles&&Object.hasOwn(m.unrenderableTiles,tile.id)){const error=Error('Prebuilt geographic tile has no renderable features');error.code='UNRENDERABLE_TILE';throw error;}return null;}
 if(!matches(e.bounds,tile.bounds)||!Number.isInteger(e.bytes)||e.bytes<=0||e.bytes>TILE_MAX_COMPRESSED||!Number.isInteger(e.decodedBytes)||e.decodedBytes<=0||e.decodedBytes>TILE_MAX_DECODED||!/^([a-f0-9]{64})$/.test(e.sha256)||e.file!==tile.id+'-'+e.sha256.slice(0,16)+'.json.gz')throw Error('Invalid offline tile metadata');
 const response=await fetcher(new URL(e.file,base),{signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Offline tile unavailable');
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength!==e.bytes||await sha256Hex(bytes)!==e.sha256)throw Error('Offline tile checksum mismatch');
 const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
 const reader=stream.getReader(),chunks=[];let size=0;
 try{
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>e.decodedBytes||size>TILE_MAX_DECODED)throw Error('Offline tile exceeds decoded size');chunks.push(value);}
 }catch(error){await reader.cancel().catch(()=>{});throw error;}
 finally{reader.releaseLock();}
 if(size!==e.decodedBytes)throw Error('Offline tile decoded length mismatch');
 const text=await new Blob(chunks).text();
 return validateTilePayload(JSON.parse(text),tile);
 };
}
