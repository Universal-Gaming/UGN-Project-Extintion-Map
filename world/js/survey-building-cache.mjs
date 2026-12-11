import {sha256Hex} from './survey-offline.mjs';

const CACHE_NAME='ugn-nyc-survey-build71-geography-v1';
const BUILDING_CACHE_PATH='/survey-cache/buildings-v1/';
const PREFIX=new URL('.'+BUILDING_CACHE_PATH,import.meta.url).href;
const MAX_AGE=7*24*60*60*1000;
const MAX_BYTES=8*1024*1024;

// Complete building-only queries have independent cache keys. Reusing a stored
// road tile never makes its missing building layer look complete. Empty complete
// source responses are valid; failed/aborted/invalid responses are not entries.
export function createBuildingResultCache({storage=globalThis.caches,now=Date.now,maxMemory=24,maxStored=64}={}){
 if(!Number.isSafeInteger(maxMemory)||maxMemory<1||!Number.isSafeInteger(maxStored)||maxStored<1)throw Error('Invalid building cache capacity');
 const memory=new Map();
 async function store(){
 try{const value=await storage?.open(CACHE_NAME);return value&&['match','put','keys','delete'].every(k=>typeof value[k]==='function')?value:null;}
 catch{return null;}
 }
 async function resolve(key,load,validate,signal){
 const cache=await store(),url=PREFIX+encodeURIComponent(key)+'.json';
 signal?.throwIfAborted();
 try{
 const entry=await cache?.match(url);
 if(entry){
 const text=await entry.text();if(text.length>MAX_BYTES)throw Error('Oversized building cache record');
 const envelope=JSON.parse(text),age=now()-envelope.saved;
 if(envelope.version!==1||!Number.isFinite(envelope.saved)||age<0||age>=MAX_AGE||
  !/^[a-f0-9]{64}$/.test(envelope.sha256))throw Error('Expired or malformed building cache record');
 const serialized=JSON.stringify(envelope.data);
 if(await sha256Hex(new TextEncoder().encode(serialized))!==envelope.sha256)throw Error('Building cache checksum mismatch');
 validate(envelope.data);signal?.throwIfAborted();return {data:envelope.data,saved:envelope.saved};
 }
 }catch(error){
 signal?.throwIfAborted();
 try{await cache?.delete(url);}catch{}
 }
 const data=await load();signal?.throwIfAborted();validate(data);
 const serialized=JSON.stringify(data),serializedBytes=new TextEncoder().encode(serialized),saved=now();
 if(serializedBytes.byteLength>MAX_BYTES)throw Error('Building result exceeds bounded cache size');
 try{
 if(cache){
 const envelope={version:1,saved,sha256:await sha256Hex(serializedBytes),data};
 signal?.throwIfAborted();
 await cache.put(url,new Response(JSON.stringify(envelope),{headers:{'Content-Type':'application/json'}}));
 // Immutable preview revisions have different URL prefixes but share this
 // cache: the cap covers building entries from all those revisions together.
 const keys=(await cache.keys()).filter(key=>new URL(key.url).pathname.includes(BUILDING_CACHE_PATH));
 for(const oldest of keys.slice(0,Math.max(0,keys.length-maxStored)))await cache.delete(oldest);
 }
 }catch(error){signal?.throwIfAborted();}
 return {data,saved};
 }
 return async(key,load,validate,{signal}={})=>{
 signal?.throwIfAborted();
 const prior=memory.get(key);
 if(prior&&prior.expires>now()){
 memory.delete(key);memory.set(key,prior);return prior.pending;
 }
 memory.delete(key);
 const entry={expires:now()+MAX_AGE};
 entry.pending=resolve(key,load,validate,signal).then(({data,saved})=>{entry.expires=saved+MAX_AGE;return data;}).catch(error=>{
 if(memory.get(key)===entry)memory.delete(key);throw error;
 });
 memory.set(key,entry);
 while(memory.size>maxMemory)memory.delete(memory.keys().next().value);
 return entry.pending;
 };
}
