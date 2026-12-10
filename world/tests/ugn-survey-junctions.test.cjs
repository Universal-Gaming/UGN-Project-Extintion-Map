const test=require('node:test'),assert=require('node:assert/strict');
test('surface intersections require three distinct connected arms and exclude elevated segments',async()=>{
 const {junctions}=await import('../js/survey-junctions.mjs');
 const road=(id,x,z,level=0)=>({id,width:10,levels:[level,level],points:[{x:0,z:0},{x,z}]});
 const roads=[road(1,10,0),road(2,-10,0),road(3,0,10),road(4,0,-10,1),road(5,20,0)];
 const j=junctions(roads);assert.equal(j.length,1);assert.equal(j[0].arms.length,3);assert.equal(j[0].radius,5);
 assert.equal(junctions(roads.slice(0,2)).length,0);
});
