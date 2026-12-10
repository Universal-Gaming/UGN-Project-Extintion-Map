const test=require('node:test');
const assert=require('node:assert/strict');
test('facade style is stable for a building identity and varies across records',async()=>{
 const {facadeStyle}=await import('../js/survey-architecture.mjs');
 const a={sourceId:112,height:17};assert.deepEqual(facadeStyle(a),facadeStyle({...a}));
 const walls=new Set(Array.from({length:64},(_,i)=>facadeStyle({sourceId:i,height:17}).wall));
 assert.ok(walls.size>=4);
 assert.ok(facadeStyle({sourceId:1,height:55}).floorHeight>facadeStyle(a).floorHeight);
});
test('foundation reaches the lower ground while preserving height above upper ground',async()=>{
 const {foundationHeights}=await import('../js/survey-architecture.mjs');
 assert.deepEqual(foundationHeights([10,14,12,NaN]),{base:14,bottom:9.7});
 assert.deepEqual(foundationHeights([NaN]),{base:0,bottom:0});
});
