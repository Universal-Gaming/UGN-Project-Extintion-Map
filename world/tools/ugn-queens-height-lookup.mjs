// Recheck missing Queens roof heights against the live official NYC footprint service.
// This produces evidence only: never substitute guessed heights.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {SOURCES,feet} from '../js/nyc-survey.mjs';
const dir=process.argv[2]||'queens-pilot-tiles';
const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
const records=new Map();
for(const [tile,info] of Object.entries(manifest.tiles)){
 for(const r of info.missingHeightRecords||[]){
  const key=String(r.sourceId);
  if(!records.has(key))records.set(key,{...r,tiles:[]});
  records.get(key).tiles.push(tile);
 }
}
if(!records.size)throw Error('No missing-height records found; check manifest schema');
const ids=[...records.keys()];
const params=new URLSearchParams({f:'json',where:'FID IN ('+ids.map(x=>Number(x)).join(',')+')',outFields:'FID,DOITT_ID,BIN,HEIGHTROOF,GROUNDELEV',returnGeometry:'false'});
const response=await fetch(SOURCES.buildings.url+'/query?'+params,{signal:AbortSignal.timeout(30000)});
if(!response.ok)throw Error('NYC source lookup HTTP '+response.status);
const body=await response.json();
if(body.error||!Array.isArray(body.features))throw Error('NYC source lookup invalid: '+JSON.stringify(body.error||body).slice(0,250));
const matches=new Map(body.features.map(f=>[String(f.attributes?.FID),f.attributes]));
const results=ids.map(id=>{
 const original=records.get(id),match=matches.get(id);
 const heightFeet=match?.HEIGHTROOF;
 const heightMeters=feet(heightFeet);
 const valid=heightMeters!==null&&heightMeters>0;
 return {sourceId:Number(id),buildingId:original.id,bin:original.bin,tiles:original.tiles,sourceFound:!!match,binMatches:!!match&&String(match.BIN)===String(original.bin),heightFeet:heightFeet??null,heightMeters:valid?heightMeters:null,status:!match?'not-found':!valid?'still-missing':'measured-height-available'};
});
const report={source:SOURCES.buildings.url,checkedAt:new Date().toISOString(),distinctBuildings:results.length,measured:results.filter(x=>x.status==='measured-height-available'&&x.binMatches).length,unresolved:results.filter(x=>x.status!=='measured-height-available'||!x.binMatches).length,results,limitations:['Same official building footprint dataset, not an independent alternate height source','No changes to renderable buildings or game data']};
await writeFile(join(dir,'missing-height-source-lookup.json'),JSON.stringify(report,null,2));
console.log('QUEENS_HEIGHT_SOURCE_LOOKUP',JSON.stringify(report));
if(results.some(x=>!x.sourceFound||!x.binMatches))process.exitCode=1;
