const test=require('node:test'),assert=require('node:assert/strict');
test('replacement admission is non-mutating and still enforces count and byte caps',async()=>{
 const {TileBudget}=await import('../js/ugn-gpu-budget.mjs');
 const b=new TileBudget({maxTileBytes:70,maxBufferBytes:70,tileBudgetBytes:100,maxTiles:2,limits:{maxTextureDimension2D:1024}});
 const r=bytes=>({bytes,largestBuffer:bytes,maxTextureDimension:0});
 assert.equal(b.reserve('a',r(45)),true);assert.equal(b.reserve('b',r(45)),true);
 assert.equal(b.admits('c',r(50)),false);assert.equal(b.admits('c',r(50),'a'),true);
 assert.equal(b.admits('c',r(60),'a'),false);assert.equal(b.admits('c',r(75),'a'),false);assert.equal(b.admits('c',r(50),'missing'),false);
 assert.equal(b.bytes,90);assert.equal(b.entries.size,2);b.release('a');assert.equal(b.reserve('c',r(50)),true);assert.equal(b.bytes,95);
});
