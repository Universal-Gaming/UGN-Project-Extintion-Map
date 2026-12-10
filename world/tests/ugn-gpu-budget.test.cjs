const test=require('node:test'),assert=require('node:assert/strict');
const mod=()=>import('../js/ugn-gpu-budget.mjs');
test('device profile respects actual device limits and compatibility feature',async()=>{
 const {deviceProfile}=await mod();
 const device={limits:{maxBufferSize:8*1024*1024,maxTextureDimension2D:2048},features:new Set()};
 const p=deviceProfile(device);
 assert.equal(p.core,false);assert.equal(p.maxBufferBytes,8*1024*1024);assert.equal(p.maxTileBytes,8*1024*1024);assert.equal(p.maxTiles,6);
 assert.equal(deviceProfile({...device,features:new Set(['core-features-and-limits'])}).maxFrames,2);
});
test('budget rejects oversized and excess resident tiles, releases ownership',async()=>{
 const {TileBudget}=await mod();
 const b=new TileBudget({maxTileBytes:100,maxBufferBytes:50,tileBudgetBytes:150,maxTiles:2,limits:{maxTextureDimension2D:256}});
 const r={bytes:70,largestBuffer:45,maxTextureDimension:128};
 assert.ok(b.reserve('a',r));assert.ok(b.reserve('b',r));assert.equal(b.bytes,140);
 assert.equal(b.reserve('c',r),false);assert.equal(b.reserve('a',{...r,largestBuffer:51}),false);
 assert.equal(b.reserve('a',{...r,maxTextureDimension:512}),false);
 b.release('a');assert.ok(b.reserve('c',r));assert.equal(b.bytes,140);
});
test('resource estimates deduplicate shared arrays and textures',async()=>{
 const {estimateResources}=await mod();
 const a={array:new Float32Array(12)},t={isTexture:true,image:{width:8,height:8},generateMipmaps:false},m={map:t};
 const node={geometry:{attributes:{position:a,normal:a}},material:m};
 const r=estimateResources({traverse(cb){cb(node);cb(node);}});
 assert.equal(r.bytes,48+256);assert.equal(r.largestBuffer,48);assert.equal(r.textures,1);
});
test('frame gate limits outstanding frames and releases on rejection',async()=>{
 const {FrameGate}=await mod();const gate=new FrameGate(2);let done;
 const p=gate.submit(new Promise(r=>{done=r;}));const q=gate.submit(Promise.resolve());
 assert.equal(gate.canSubmit(),false);await q;assert.equal(gate.canSubmit(),true);
 done();await p;await assert.rejects(gate.submit(Promise.reject(Error('lost'))));assert.equal(gate.pending,0);
});
test('LOD hysteresis and adaptive resolution retain bounded values',async()=>{
 const {detailVisible,nextScale}=await mod();
 assert.equal(detailVisible(370,false),false);assert.equal(detailVisible(370,true),true);
 assert.equal(nextScale(.5,100),.5);assert.equal(nextScale(1,5),1);assert.ok(nextScale(.75,30)<.75);
});
