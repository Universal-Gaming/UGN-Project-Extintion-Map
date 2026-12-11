const test=require('node:test'),assert=require('node:assert/strict');
const hill={points:[{x:0,y:0,z:0},{x:10,y:10,z:0},{x:0,y:10,z:10},{x:10,y:0,z:10}],indices:[0,2,1,1,2,3]};
const quad=[{x:0,z:2},{x:10,z:2},{x:10,z:8},{x:0,z:8}];
function surfaceArea(positions){
 let area=0;for(let i=0;i<positions.length;i+=9)
 area+=Math.abs((positions[i+3]-positions[i])*(positions[i+8]-positions[i+2])-(positions[i+5]-positions[i+2])*(positions[i+6]-positions[i]))/2;
 return area;
}

test('ribbon clipping crosses a ground slope boundary without losing area, duplication, or buried interiors',async()=>{
 const {createSurveySurface}=await import('../js/survey-ground.mjs');
 const surface=createSurveySurface(hill,{binSize:2}),positions=[];
 surface.appendQuad(positions,quad,.12);
 assert.ok(positions.length>18,'the ribbon must split at the ground slope boundary');
 assert.ok(Math.abs(surfaceArea(positions)-60)<1e-8,'clipped pavement conserves the original rectangle area exactly');
 assert.ok(surface.heightAt(5,5)>10,'the cover ridge differs from independent bilinear DEM sampling');
 for(let i=0;i<positions.length;i+=9){
 const x=(positions[i]+positions[i+3]+positions[i+6])/3,z=(positions[i+2]+positions[i+5]+positions[i+8])/3,
 y=(positions[i+1]+positions[i+4]+positions[i+7])/3;
 assert.ok(Math.abs(y-surface.heightAt(x,z)-.12)<1e-7,'each triangle interior lies above the same cover plane');
 }
 assert.equal(surface.heightAt(10.1,5),null);
 assert.equal(surface.heightAt(NaN,5),null);
});

test('culled ground triangles cannot be reintroduced by a road or controller ground query',async()=>{
 const {createSurveySurface}=await import('../js/survey-ground.mjs');
 const surface=createSurveySurface({...hill,indices:[0,2,1]}),positions=[];
 surface.appendQuad(positions,quad,.12);
 assert.ok(Math.abs(surfaceArea(positions)-30)<1e-8,'only the retained half is paved');
 assert.equal(surface.heightAt(9,9),null);
 assert.equal(surface.triangleCount,1);
 for(let i=0;i<positions.length;i+=3)assert.ok(positions[i]+positions[i+2]<=10+1e-8);
});

test('surface heights use the exact Float32 cover buffer and preserve linear terrain',async()=>{
 const {createSurveySurface}=await import('../js/survey-ground.mjs');
 const points=hill.points.map(p=>({x:p.x+22345.6789,z:p.z-10234.5678,y:7+p.x*.1+p.z*.2}));
 const surface=createSurveySurface({...hill,points});
 for(const p of points)assert.equal(surface.heightAt(Math.fround(p.x),Math.fround(p.z)),Math.fround(p.y+.04));
 const x=Math.fround(points[0].x)*.4+Math.fround(points[1].x)*.3+Math.fround(points[2].x)*.3,
 z=Math.fround(points[0].z)*.4+Math.fround(points[1].z)*.3+Math.fround(points[2].z)*.3;
 const expected=Math.fround(points[0].y+.04)*.4+Math.fround(points[1].y+.04)*.3+Math.fround(points[2].y+.04)*.3;
 assert.ok(Math.abs(surface.heightAt(x,z)-expected)<1e-9);
 assert.throws(()=>createSurveySurface(hill,{binSize:0}),/bin size/);
});
