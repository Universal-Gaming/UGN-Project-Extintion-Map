// Build representative same-origin tiles for all five boroughs, using authoritative NYC GIS.
import {PILOTS,SOURCES,tileAt,loadTile} from '../js/nyc-survey.mjs';
import {validateTilePayload,TILE_FORMAT,TILE_MAX_COMPRESSED,TILE_MAX_DECODED} from '../js/survey-offline.mjs';
import {mkdir,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const out=process.argv[2]||'survey-tiles';
await mkdir(out,{recursive:true});
const tiles={},regions={};
for(const [region,pilot] of Object.entries(PILOTS)){
 const tile=tileAt(...pilot.center);
 if(!tile)throw Error('Missing tile for '+region);
 let raw,last;
 for(let attempt=0;attempt<3;attempt++){
 try{raw=await loadTile(tile);break;}catch(error){last=error;await new Promise(r=>setTimeout(r,1000*(attempt+1)));}
 }
 if(!raw)throw last;
 const payload={version:TILE_FORMAT,id:tile.id,bounds:tile.bounds,raw};
 validateTilePayload(payload,tile);
 if(!raw.buildings.length||!raw.streets.length)throw Error('Incomplete representative coverage: '+region);
 const json=Buffer.from(JSON.stringify(payload)),compressed=gzipSync(json,{level:9});
 if(json.length>TILE_MAX_DECODED||compressed.length>TILE_MAX_COMPRESSED)throw Error('Tile exceeds payload budget: '+tile.id);
 const sha256=createHash('sha256').update(compressed).digest('hex'),file=tile.id+'-'+sha256.slice(0,16)+'.json.gz';
 if(!gunzipSync(compressed).equals(json))throw Error('Tile round trip failed');
 await writeFile(join(out,file),compressed);
 tiles[tile.id]={file,sha256,bytes:compressed.length,decodedBytes:json.length,bounds:tile.bounds,sourceCounts:raw.sourceCounts,renderableBuildings:raw.buildings.length,streetLines:raw.streets.length,missingHeights:raw.missingHeights};
 regions[region]=tile.id;
 console.log(JSON.stringify({region,tile:tile.id,...tiles[tile.id]}));
}
const manifest={version:TILE_FORMAT,scope:'Five representative grid tiles; not citywide detailed coverage',coordinateFrame:'UGN Manhattan-aligned metre frame',sources:{buildings:SOURCES.buildings.url,streets:SOURCES.streets.url},generated:new Date().toISOString(),regions,tiles};
await writeFile(join(out,'manifest.tmp'),JSON.stringify(manifest,null,2));
await rename(join(out,'manifest.tmp'),join(out,'manifest.json'));
console.log('Validated representative tiles:',Object.keys(tiles).length);
