import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {validateTilePayload,TILE_FORMAT} from '../js/survey-offline.mjs';
const revision=process.env.GITHUB_SHA||execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if(!/^[a-f0-9]{40}$/.test(revision))throw Error('Invalid preview source revision');
const names=['queens','brooklyn','bronx','staten'];
const root='nyc-v2-artifacts',out='dist/world/js/survey-tiles';
await mkdir(out,{recursive:true});
const combined={version:TILE_FORMAT,scope:'NYC V2 isolated preview, bounded tiles only',tiles:{},emptyTiles:[],unrenderableTiles:{},failures:{},boroughs:{}};
for(const borough of names){
 const dir=join(root,'nyc-v2-'+borough),m=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
 if(m.version!==TILE_FORMAT)throw Error('Format mismatch '+borough);
 combined.boroughs[borough]={requested:m.requestedTiles,generated:m.generatedTiles};
 for(const [id,meta] of Object.entries(m.tiles)){
  if(combined.tiles[id])throw Error('Overlapping tile '+id);
  const bytes=await readFile(join(dir,meta.file));
  if(bytes.length!==meta.bytes||createHash('sha256').update(bytes).digest('hex')!==meta.sha256)throw Error('Checksum mismatch '+id);
  const json=gunzipSync(bytes);
  if(json.length!==meta.decodedBytes)throw Error('Decoded size mismatch '+id);
  const payload=JSON.parse(json.toString());
  validateTilePayload(payload,{id,bounds:meta.bounds,center:payload.raw.center});
  combined.tiles[id]=meta;await copyFile(join(dir,meta.file),join(out,meta.file));
 }
 for(const id of m.emptyTiles||[])combined.emptyTiles.push(id);
 Object.assign(combined.unrenderableTiles,m.unrenderableTiles||{});
 Object.assign(combined.failures,m.failures||{});
}
if(Object.keys(combined.failures).length)throw Error('Source GIS failures in preview');
await writeFile(join(out,'manifest.json'),JSON.stringify(combined,null,2));
const entryPath='dist/world/js/main.js';
const entry=await readFile(entryPath,'utf8');
if(!entry.includes('__UGN_PREVIEW_REVISION__'))throw Error('Missing preview runtime revision marker');
await writeFile(entryPath,entry.replace('__UGN_PREVIEW_REVISION__',revision));
console.log('V2_PREVIEW_TILES',JSON.stringify({tiles:Object.keys(combined.tiles).length,empty:combined.emptyTiles.length,boroughs:combined.boroughs}));
console.log('V2_PREVIEW_REVISION',revision);
