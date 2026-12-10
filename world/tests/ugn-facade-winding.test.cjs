const test=require('node:test'),assert=require('node:assert/strict');
test('facade outward direction respects both winding orders and courtyard holes',async()=>{
 const {facadeOutwardSign}=await import('../js/survey-architecture.mjs');
 const ccw=[{x:10000,z:10000},{x:10010,z:10000},{x:10010,z:10010},{x:10000,z:10010}];
 const cw=[...ccw].reverse();
 assert.equal(facadeOutwardSign(ccw),-1);assert.equal(facadeOutwardSign(cw),1);
 assert.equal(facadeOutwardSign(ccw,true),1);assert.equal(facadeOutwardSign(cw,true),-1);
 assert.equal(facadeOutwardSign([{x:0,z:0},{x:1,z:1},{x:2,z:2}]),0);
});
