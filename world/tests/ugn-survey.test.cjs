const test=require('node:test'),assert=require('node:assert/strict');
const mod=()=>import('../js/nyc-survey.mjs');
test('world frame round trips all pilot centers',async()=>{
 const {PILOTS,toWorld,toLonLat,inside}=await mod();
 for(const p of Object.values(PILOTS)){const w=toWorld(...p.center),ll=toLonLat(w.x,w.z);assert.ok(Math.abs(ll[0]-p.center[0])<1e-9);assert.ok(Math.abs(ll[1]-p.center[1])<1e-9);assert.ok(inside(ll,p.bounds));}
});
test('retains surveyed height, holes and missing height counts',async()=>{
 const {normalizeBuildings}=await mod();
 const square=[[-73.985,40.691],[-73.9849,40.691],[-73.9849,40.6911],[-73.985,40.691]];
 const hole=[[-73.98498,40.69102],[-73.98495,40.69102],[-73.98495,40.69105],[-73.98498,40.69102]];
 const geometry={type:'Polygon',coordinates:[square,hole]};
 const r=normalizeBuildings([{properties:{FID:1,HEIGHTROOF:100,GROUNDELEV:20},geometry},{properties:{FID:2,HEIGHTROOF:null},geometry}]);
 assert.equal(r.buildings.length,1);assert.equal(r.missingHeights,1);assert.equal(r.buildings[0].height,30.48);assert.equal(r.buildings[0].polygons[0].holes.length,1);assert.equal(r.buildings[0].polygons[0].outer.length,3);
});
test('street names and level metadata survive normalization',async()=>{
 const {normalizeStreets}=await mod();const r=normalizeStreets([{properties:{ST_NAME:'TEST FIXTURE',ST_WIDTH:40,FRM_LVL_CO:0,TO_LVL_CO:1},geometry:{type:'LineString',coordinates:[[-73.98,40.69],[-73.98,40.691]]}}]);
 assert.equal(r[0].name,'TEST FIXTURE');assert.equal(r[0].width,12.192);assert.deepEqual(r[0].levels,[0,1]);
});
test('rejects incomplete upstream batches and mismatched IDs',async()=>{
 const {fetchFeatures,SOURCES,PILOTS}=await mod();
 for(const features of [[],[{properties:{FID:999}}]]){
 const fake=async url=>({ok:true,json:async()=>url.includes('returnIdsOnly')?{objectIds:[1]}:{type:'FeatureCollection',features}});
 await assert.rejects(fetchFeatures(SOURCES.buildings,PILOTS.brooklyn.bounds,fake),/Incomplete|identity mismatch/);
 }
});
test('fetches unique feature identities in bounded batches',async()=>{
 const {fetchFeatures,SOURCES,PILOTS}=await mod();
 let calls=0;const fake=async url=>{calls++;const q=new URL(url).searchParams;return {ok:true,json:async()=>q.has('returnIdsOnly')?{objectIds:[2,1,2]}:{type:'FeatureCollection',features:q.get('objectIds').split(',').map(id=>({properties:{FID:Number(id)}}))}}};
 const r=await fetchFeatures(SOURCES.buildings,PILOTS.queens.bounds,fake);assert.equal(r.length,2);assert.equal(calls,2);
});

test('continuous tile grid covers five borough centers and adjacent areas',async()=>{
 const {PILOTS,tileAt,inside}=await mod();
 for(const p of Object.values(PILOTS)){
 const tile=tileAt(...p.center);assert.ok(tile);assert.ok(inside(p.center,tile.bounds));
 const adjacent=tileAt(tile.center[0]+0.004,tile.center[1]);assert.notEqual(adjacent.id,tile.id);assert.ok(Math.abs(adjacent.bounds[0]-tile.bounds[2])<1e-9);
 }
 assert.equal(tileAt(-90,40),null);
});
