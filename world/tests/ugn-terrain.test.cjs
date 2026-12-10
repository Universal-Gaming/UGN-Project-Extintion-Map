const test=require('node:test');
const assert=require('node:assert/strict');
test('DEM sample uses world coordinates, pixel centers and bilinear interpolation',async()=>{
 const {createHeightSampler}=await import('../js/nyc-terrain.mjs');
 const {toWorld}=await import('../js/nyc-survey.mjs');
 const meta={crs:'EPSG:4326',width:2,height:2,transform:[.01,0,-74,0,-.01,41]};
 const get=createHeightSampler(meta,new Float32Array([10,20,30,40]));
 const p=toWorld(-73.99,40.99);
 assert.ok(Math.abs(get(p.x,p.z)-25)<1e-7);
 const q=toWorld(-74.1,40.99);assert.equal(get(q.x,q.z),null);
 const bad=createHeightSampler(meta,new Float32Array([10,20,NaN,40]));
 assert.equal(bad(p.x,p.z),null);
 assert.throws(()=>createHeightSampler({...meta,crs:'EPSG:3857'},new Float32Array(4)));
});
test('terrain triangles exclude unavailable and off-land samples',async()=>{
 const {terrainPatch}=await import('../js/nyc-terrain.mjs');
 const {toLonLat}=await import('../js/nyc-survey.mjs');
 const tile={bounds:[-74,40.9,-73.99,40.91]};
 const patch=terrainPatch(tile,()=>15,(x,z)=>toLonLat(x,z)[0]<-73.994,4);
 assert.equal(patch.points.length,25);assert.ok(patch.indices.length>0&&patch.indices.length<96);
 assert.ok(patch.indices.every(i=>patch.points[i].y===15));
});
