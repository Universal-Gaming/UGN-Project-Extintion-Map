const test=require('node:test'),assert=require('node:assert/strict');
test('static index retains original tile ownership and yields',async()=>{
 const {buildInstanceTileIndex}=await import('../js/survey-instance-index.mjs');
 const mesh={count:256,instanceMatrix:{array:new Float32Array(256*16)}};
 for(let i=0;i<256;i++)mesh.instanceMatrix.array[i*16+12]=i;
 let clock=0,yields=0;
 const index=await buildInstanceTileIndex([mesh],x=>x<128?'a':'b',{clock:()=>++clock*5,yieldTask:async()=>{yields++;}});
 assert.equal(index.get('a').length,128);assert.equal(index.get('b').length,128);assert.equal(index.get('b')[0][1],128);assert.ok(yields>0);
 mesh.instanceMatrix.array[128*16+12]=-1;assert.equal(index.get('b')[0][1],128);
});
test('empty manifest entry avoids payload fetch and exposes typed outcome',async()=>{
 const {createOfflineTileReader}=await import('../js/survey-offline.mjs');let requests=0;
 const reader=createOfflineTileReader({fetcher:async()=>{requests++;return {ok:true,json:async()=>({version:1,tiles:{},emptyTiles:['grid-1-2'],unrenderableTiles:{'grid-1-4':{sourceCounts:{buildings:1,streets:0}}}})};}});
 await assert.rejects(reader({id:'grid-1-2',bounds:[0,0,1,1]}),e=>e.code==='EMPTY_TILE');
 await assert.rejects(reader({id:'grid-1-4',bounds:[0,0,1,1]}),e=>e.code==='UNRENDERABLE_TILE');
 assert.equal(await reader({id:'grid-1-3',bounds:[0,0,1,1]}),null);assert.equal(requests,1);
});
