const test=require('node:test'),assert=require('node:assert/strict');
test('rolling frame percentiles, skipped callbacks and reset',async()=>{
 const {FrameMetrics}=await import('../js/ugn-frame-metrics.mjs');
 const m=new FrameMetrics(4);m.record(0,1);m.record(10,2);m.record(30,3);m.record(60,4);m.record(100,5);m.record(150,6);m.skip();
 const r=m.snapshot();assert.equal(r.samples,4);assert.equal(r.windowMs,140);assert.equal(r.frameMs.p50,30);assert.equal(r.frameMs.p95,50);assert.equal(r.frameMs.p99,50);assert.equal(r.cpuRenderMs.p50,4);assert.equal(r.skippedCallbacks,1);assert.ok(Math.abs(r.fps-4000/140)<1e-9);
 m.reset();assert.deepEqual(m.snapshot(),{samples:0,skippedCallbacks:0});
});
test('renderer counters are explicitly selected and omit unavailable values',async()=>{
 const {rendererCounters}=await import('../js/ugn-frame-metrics.mjs');const r=rendererCounters({render:{drawCalls:12,triangles:50},memory:{total:2048,geometries:3,texturesSize:NaN}});
 assert.deepEqual(r,{render:{drawCalls:12,triangles:50},compute:{},memory:{geometries:3,total:2048}});
});
