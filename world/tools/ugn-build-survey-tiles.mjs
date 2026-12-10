// Build representative same-origin tiles for all five boroughs, using authoritative NYC GIS.
import {PILOTS,SOURCES,tileAt,loadTile} from '../js/nyc-survey.mjs';
import {validateTilePayload,TILE_FORMAT,TILE_MAX_COMPRESSED,TILE_MAX_DECODED} from '../js/survey-offline.mjs';
import {mkdir,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const out=process.argv[2]||'survey-tiles';
await mkdir(out,{recursive:true});
const tiles={},regions={},empty=[],unrenderable={};
// Add real-data neighborhoods on the user's observed southern Brooklyn flight corridor.
const neighborhoods={...PILOTS,brooklyn_south:{center:[-73.980,40.6595],radius:3},brooklyn_link:{center:[-73.980,40.6745],radius:2}};
for(const [region,pilot] of Object.entries(neighborhoods)){
 const center=tileAt(...pilot.center);
 if(!center)throw Error('Missing tile for '+region);
 regions[region]=center.id;
 // Central tile first, then five rings for borough pilots and smaller targeted corridor neighborhoods.
 const candidates=[center];
 const radius=pilot.radius??5;
 for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++)if(dx||dy){const t=tileAt(center.center[0]+dx*.004,center.center[1]+dy*.003);if(t)candidates.push(t);}
 for(const tile of candidates){
 if(tiles[tile.id]||empty.includes(tile.id)||Object.hasOwn(unrenderable,tile.id))continue;
 let raw,last;
 for(let attempt=0;attempt<3;attempt++){
 try{raw=await loadTile(tile);break;}catch(error){last=error;if(error.code==='EMPTY_TILE'||error.code==='UNRENDERABLE_TILE')break;await new Promise(r=>setTimeout(r,1000*(attempt+1)));}
 }
 if(!raw){if(tile.id!==center.id&&last?.code==='EMPTY_TILE'){empty.push(tile.id);continue;}if(tile.id!==center.id&&last?.code==='UNRENDERABLE_TILE'){unrenderable[tile.id]={sourceCounts:last.sourceCounts,bounds:tile.bounds};console.warn('Unrenderable geographic tile',tile.id,JSON.stringify(last.sourceCounts));continue;}throw last;}
 const payload={version:TILE_FORMAT,id:tile.id,bounds:tile.bounds,raw};
 validateTilePayload(payload,tile);
 if(tile.id===center.id&&(!raw.buildings.length||!raw.streets.length))throw Error('Incomplete representative coverage: '+region);
 const json=Buffer.from(JSON.stringify(payload)),compressed=gzipSync(json,{level:9});
 if(json.length>TILE_MAX_DECODED||compressed.length>TILE_MAX_COMPRESSED)throw Error('Tile exceeds payload budget: '+tile.id);
 const sha256=createHash('sha256').update(compressed).digest('hex'),file=tile.id+'-'+sha256.slice(0,16)+'.json.gz';
 if(!gunzipSync(compressed).equals(json))throw Error('Tile round trip failed');
 await writeFile(join(out,file),compressed);
 tiles[tile.id]={file,sha256,bytes:compressed.length,decodedBytes:json.length,bounds:tile.bounds,sourceCounts:raw.sourceCounts,renderableBuildings:raw.buildings.length,streetLines:raw.streets.length,missingHeights:raw.missingHeights};
 console.log(JSON.stringify({region,tile:tile.id,...tiles[tile.id]}));
 }
}
const manifest={version:TILE_FORMAT,scope:'Five borough pilot neighborhoods with five rings plus southern Brooklyn flight corridor; not citywide detailed coverage',emptyTiles:empty,unrenderableTiles:unrenderable,coordinateFrame:'UGN Manhattan-aligned metre frame',sources:{buildings:SOURCES.buildings.url,streets:SOURCES.streets.url},generated:new Date().toISOString(),regions,tiles};
await writeFile(join(out,'manifest.tmp'),JSON.stringify(manifest,null,2));
await rename(join(out,'manifest.tmp'),join(out,'manifest.json'));
console.log('Validated representative tiles:',Object.keys(tiles).length,'Empty geographic tiles:',empty.length,'Unrenderable geographic tiles:',Object.keys(unrenderable).length);
