const test=require('node:test'),assert=require('node:assert/strict');
function storage(){
 const entries=new Map();const url=value=>typeof value==='string'?value:value.url;
 const cache={async match(key){return entries.get(url(key))?.clone();},async put(key,value){entries.set(url(key),value.clone());},
  async keys(){return [...entries.keys()].map(url=>({url}));},async delete(key){return entries.delete(url(key));}};
 return {entries,cache,storage:{open:async()=>cache}};
}
const validate=data=>{if(data?.complete!==true||!Array.isArray(data.records))throw Error('Incomplete data');};

test('bounded building cache reuses complete empty sources and verifies stored payload hashes before reuse',async()=>{
 const {createBuildingResultCache}=await import('../js/survey-building-cache.mjs'),s=storage();let calls=0;
 const load=async()=>{calls++;return {complete:true,records:[]};};
 const first=createBuildingResultCache({storage:s.storage});
 await first('grid-a',load,validate);await first('grid-a',load,validate);assert.equal(calls,1);
 const second=createBuildingResultCache({storage:s.storage});await second('grid-a',load,validate);assert.equal(calls,1);
 const key=[...s.entries.keys()][0],bad=await s.entries.get(key).json();bad.data.records=['tampered'];
 s.entries.set(key,new Response(JSON.stringify(bad)));
 const third=createBuildingResultCache({storage:s.storage});await third('grid-a',load,validate);assert.equal(calls,2);
 assert.equal((await s.entries.get(key).json()).data.records.length,0);
});

test('memory and persistent building caches stay bounded and expired records cannot extend their freshness through memory',async()=>{
 const {createBuildingResultCache}=await import('../js/survey-building-cache.mjs'),s=storage();let time=0,calls=0;
 const now=()=>time,load=async()=>({complete:true,records:[++calls]}),cache=createBuildingResultCache({storage:s.storage,now,maxMemory:2,maxStored:2});
 for(const key of ['a','b','c'])await cache(key,load,validate);
 assert.equal(s.entries.size,2);assert.ok([...s.entries.keys()].every(key=>!key.endsWith('/a.json')));
 const again=createBuildingResultCache({storage:s.storage,now,maxMemory:2,maxStored:2});
 time=6*24*60*60*1000;await again('c',load,validate);assert.equal(calls,3);
 time=8*24*60*60*1000;await again('c',load,validate);assert.equal(calls,4,'old disk entries must not get a new seven-day memory TTL');
 await cache('a',load,validate);assert.equal(calls,5,'evicted memory and disk entries are actually released');
 assert.equal(s.entries.size,2);
});

test('failed, invalid and aborted building data never enters the caches and unavailable storage does not block live completion',async()=>{
 const {createBuildingResultCache}=await import('../js/survey-building-cache.mjs'),s=storage(),cache=createBuildingResultCache({storage:s.storage});
 await assert.rejects(cache('a',async()=>{throw Error('network');},validate),/network/);
 await assert.rejects(cache('a',async()=>({complete:false,records:[]}),validate),/Incomplete/);
 assert.equal(s.entries.size,0);
 const controller=new AbortController();
 await assert.rejects(cache('a',async()=>{controller.abort();return {complete:true,records:[]};},validate,{signal:controller.signal}),error=>error.name==='AbortError');
 assert.equal(s.entries.size,0);
 const good=await cache('a',async()=>({complete:true,records:[]}),validate);assert.equal(good.complete,true);
 const disabled=createBuildingResultCache({storage:{open:async()=>{throw Error('private browsing');}}});
 assert.equal((await disabled('a',async()=>good,validate)).complete,true);
});
