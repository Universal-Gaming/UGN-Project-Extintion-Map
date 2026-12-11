const test=require('node:test'),assert=require('node:assert/strict');
const tile={bounds:[-73.99,40.69,-73.986,40.693]};

test('surveyed streets cover procedural ground even when DEM is unavailable',async()=>{
 const {surveyGroundPatch}=await import('../js/survey-ground.mjs');
 const p=surveyGroundPatch(tile,()=>null,()=>true,4);
 assert.equal(p.indices.length,4*4*6);
 assert.ok(p.points.every(v=>v.y===0));
});

test('surveyed cover samples the same elevation used by roads and collision',async()=>{
 const {surveyGroundPatch}=await import('../js/survey-ground.mjs');
 const sample=(x,z)=>20+x*.0001+z*.0002;
 const p=surveyGroundPatch(tile,sample,()=>true,4);
 assert.ok(p.indices.length>0);
 for(const v of p.points)assert.equal(v.y,sample(v.x,v.z));
});

test('cover cannot connect shores across a narrow inlet between land vertices',async()=>{
 const {surveyGroundPatch}=await import('../js/survey-ground.mjs');
 const {toLonLat}=await import('../js/nyc-survey.mjs');
 const middle=(tile.bounds[0]+tile.bounds[2])/2;
 const land=(x,z)=>Math.abs(toLonLat(x,z)[0]-middle)>.00015;
 const p=surveyGroundPatch(tile,()=>0,land,1);
 assert.equal(p.indices.length,0,'edge midpoints in water reject crossing triangles');
});

test('open water produces no survey ground',async()=>{
 const {surveyGroundPatch}=await import('../js/survey-ground.mjs');
 const p=surveyGroundPatch(tile,()=>12,()=>false,4);
 assert.equal(p.indices.length,0);
});
