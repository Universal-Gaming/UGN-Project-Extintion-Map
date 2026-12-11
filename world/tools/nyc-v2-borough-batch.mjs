// Generate a bounded Queens pilot from official NYC building and street GIS.
// This is NOT full Queens coverage or a playable preview.
import {mkdir,writeFile} from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {PILOTS,tileAt,loadTile,ownedTileData} from '../js/nyc-survey.mjs';
import {validateTilePayload,TILE_FORMAT,TILE_MAX_COMPRESSED,TILE_MAX_DECODED} from '../js/survey-offline.mjs';
const borough=process.argv[2];
if(!['queens','brooklyn','bronx','staten'].includes(borough))throw Error('Specify non-Manhattan borough');
const out=process.argv[3]||'nyc-v2-'+borough;
await mkdir(out,{recursive:true});
const center=tileAt(...PILOTS[borough].center);
if(!center)throw Error('Borough anchor outside global Manhattan-aligned grid');
const tiles={},empty=[],unrenderable={},failures={};
const candidates=[];
for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
 const t=tileAt(center.center[0]+dx*.004,center.center[1]+dy*.003);
 if(t&&!candidates.some(v=>v.id===t.id))candidates.push(t);
}
for(const [i,tile] of candidates.entries()){
 console.log('NYC V2 GIS tile '+(i+1)+'/'+candidates.length+': '+tile.id);
 let raw,err;
 for(let attempt=1;attempt<=3;attempt++){
  try{raw=await loadTile(tile);break;}
  catch(e){err=e;if(['EMPTY_TILE','UNRENDERABLE_TILE'].includes(e.code))break;console.warn('Tile attempt '+attempt+' failed:',e.message);if(attempt<3)await new Promise(r=>setTimeout(r,1000*attempt));}
 }
 if(!raw){
  if(err?.code==='EMPTY_TILE'){empty.push(tile.id);continue;}
  if(err?.code==='UNRENDERABLE_TILE'){unrenderable[tile.id]={sourceCounts:err.sourceCounts};continue;}
  failures[tile.id]=err?.message||'Unknown GIS error';continue;
 }
 // Intersecting GIS queries repeat features in adjacent tiles. Keep only
 // geometries owned by this tile, and clip road segments at tile edges.
 const owned=ownedTileData(raw,tile);
 const payload={version:TILE_FORMAT,id:tile.id,bounds:tile.bounds,raw:owned};
 validateTilePayload(payload,tile);
 const json=Buffer.from(JSON.stringify(payload)),compressed=gzipSync(json,{level:9});
 if(json.length>TILE_MAX_DECODED||compressed.length>TILE_MAX_COMPRESSED)throw Error('Tile exceeds payload budget: '+tile.id);
 if(!gunzipSync(compressed).equals(json))throw Error('Tile gzip round trip failed');
 const sha256=createHash('sha256').update(compressed).digest('hex');
 const file=tile.id+'-'+sha256.slice(0,16)+'.json.gz';
 await writeFile(join(out,file),compressed);
 tiles[tile.id]={file,sha256,bytes:compressed.length,decodedBytes:json.length,bounds:tile.bounds,sourceCounts:raw.sourceCounts,renderableBuildings:owned.buildings.length,streetLines:owned.streets.length,missingHeights:raw.missingHeights,missingHeightRecords:raw.missingHeightRecords||[]};
}
const report={version:TILE_FORMAT,scope:'NYC V2 initial 3x3 borough reference batch only; NOT complete borough coverage or a gameplay build',borough,center:center.id,requestedTiles:candidates.length,generatedTiles:Object.keys(tiles).length,emptyTiles:empty,unrenderableTiles:unrenderable,failures,tiles};
await writeFile(join(out,'manifest.json'),JSON.stringify(report,null,2));
console.log('NYC_V2_BATCH_REPORT',JSON.stringify({requested:report.requestedTiles,generated:report.generatedTiles,empty:empty.length,unrenderable:Object.keys(unrenderable).length,failed:Object.keys(failures).length}));
if(Object.keys(failures).length||!tiles[center.id]||!tiles[center.id].renderableBuildings||!tiles[center.id].streetLines)throw Error('NYC V2 batch incomplete; inspect artifact and logs');
