// Build a compact citywide navigation layer from the same NYC CSCL service used by the game.
import {SOURCES,normalizeStreets} from '../js/nyc-survey.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
const out=process.argv[2]||'dist/world/js/citywide-streets.json.gz';
const source=SOURCES.streets;
async function query(params){
 let last;
 for(let attempt=0;attempt<4;attempt++){
 try{
 const res=await fetch(source.url+'/query?'+new URLSearchParams(params),{signal:AbortSignal.timeout(45000)});
 if(!res.ok)throw Error('HTTP '+res.status);
 const data=await res.json();if(data.error)throw Error(data.error.message);return data;
 }catch(e){last=e;await new Promise(r=>setTimeout(r,1000*(attempt+1)));}
 }throw last;
}
const ids=await query({f:'json',where:'1=1',returnIdsOnly:'true'});
if(!Array.isArray(ids.objectIds))throw Error('No citywide street IDs');
const unique=[...new Set(ids.objectIds)].sort((a,b)=>a-b);
if(unique.length<50000||unique.length>500000)throw Error('Unexpected citywide record count: '+unique.length);
const batchSize=100,batches=[];
for(let i=0;i<unique.length;i+=batchSize)batches.push(unique.slice(i,i+batchSize));
let next=0,done=0;
const results=new Array(batches.length);
async function fetchBatch(batch){
 try{
 const data=await query({f:'geojson',objectIds:batch.join(','),outFields:source.fields,outSR:'4326',returnGeometry:'true'});
 if(data.type!=='FeatureCollection'||data.features.length!==batch.length||data.exceededTransferLimit||data.properties?.exceededTransferLimit)throw Error('Partial citywide batch');
 const returned=new Set(data.features.map(f=>String(f.properties?.[source.id]??f.id)));
 if(batch.some(id=>!returned.has(String(id))))throw Error('Citywide ID mismatch');
 return normalizeStreets(data.features);
 }catch(e){
 if(batch.length===1)throw Error('Cannot retrieve street record '+batch[0]+': '+e.message);
 const mid=Math.floor(batch.length/2);
 return [...await fetchBatch(batch.slice(0,mid)),...await fetchBatch(batch.slice(mid))];
 }
}
await Promise.all(Array.from({length:6},async()=>{
 while(next<batches.length){
 const i=next++,batch=batches[i];
 results[i]=await fetchBatch(batch);
 if(++done%50===0)console.log('Street batches',done,'/',batches.length);
 }
}));
const rows=results.flat();
if(rows.length<50000)throw Error('Insufficient normalized street geometry');
const records=rows.map(r=>[r.name,r.width===null?null:Math.round(r.width*10)/10,r.roadType,r.points.flatMap(p=>[Math.round(p.x*10)/10,Math.round(p.z*10)/10])]);
const payload={version:1,source:source.url,records,sourceCount:unique.length,generated:new Date().toISOString()};
await mkdir(new URL('.', 'file://'+process.cwd()+'/'+out).pathname,{recursive:true});
await writeFile(out,gzipSync(JSON.stringify(payload),{level:9}));
console.log(JSON.stringify({citywideSourceRecords:unique.length,renderedStreetLines:records.length,output:out}));
