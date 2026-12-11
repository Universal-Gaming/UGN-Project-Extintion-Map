import {terrainPatch} from './nyc-terrain.mjs';

// Cover the procedural road/roof carpet only where surveyed geometry is attached.
// Missing DEM samples use the existing flat baseline (not a measured elevation).
// Coastline and inlet checks prevent the cover from joining land across water.
export function surveyGroundPatch(tile, sample, isLand, steps=32){
 const baseline=(x,z)=>{const y=sample(x,z);return Number.isFinite(y)?y:0;};
 const patch=terrainPatch(tile,baseline,isLand,steps);
 const indices=[];
 for(let i=0;i<patch.indices.length;i+=3){
  const tri=patch.indices.slice(i,i+3),p=tri.map(k=>patch.points[k]);
  const probes=[
   [(p[0].x+p[1].x)/2,(p[0].z+p[1].z)/2],
   [(p[1].x+p[2].x)/2,(p[1].z+p[2].z)/2],
   [(p[2].x+p[0].x)/2,(p[2].z+p[0].z)/2],
   [(p[0].x+p[1].x+p[2].x)/3,(p[0].z+p[1].z+p[2].z)/3]
  ];
  if(probes.every(([x,z])=>isLand(x,z)))indices.push(...tri);
 }
 return {...patch,indices};
}

// Sample and decorate the actual retained cover triangles. The DEM is sampled
// only at the cover's vertices: resampling it independently for a road can put
// pavement below the rendered ground on a hill or across a DEM cell boundary.
// Quantization and offset match SurveyGroundCover's Float32 position buffer.
export function createSurveySurface(patch,{groundOffset=.04,binSize=16}={}){
 if(!Number.isFinite(binSize)||binSize<=0)throw Error('Invalid survey surface bin size');
 const points=patch.points.map(p=>({x:Math.fround(p.x),y:Number.isFinite(p.y)?Math.fround(p.y+groundOffset):NaN,z:Math.fround(p.z)}));
 const bins=new Map(),triangles=[];
 const key=(x,z)=>x+':'+z;
 const cross=(a,b,p)=>(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
 for(let i=0;i<patch.indices.length;i+=3){
 const [a,b,c]=patch.indices.slice(i,i+3).map(index=>points[index]);
 if(![a,b,c].every(p=>p&&[p.x,p.y,p.z].every(Number.isFinite)))continue;
 const denominator=cross(a,b,c);if(Math.abs(denominator)<1e-10)continue;
 const triangle={a,b,c,denominator,minX:Math.min(a.x,b.x,c.x),maxX:Math.max(a.x,b.x,c.x),
  minZ:Math.min(a.z,b.z,c.z),maxZ:Math.max(a.z,b.z,c.z)};
 const id=triangles.push(triangle)-1;
 for(let x=Math.floor(triangle.minX/binSize);x<=Math.floor(triangle.maxX/binSize);x++)
 for(let z=Math.floor(triangle.minZ/binSize);z<=Math.floor(triangle.maxZ/binSize);z++){
 const k=key(x,z);if(!bins.has(k))bins.set(k,[]);bins.get(k).push(id);
 }
 }
 const height=(t,x,z)=>{
 const p={x,z},u=cross(t.a,p,t.c)/t.denominator,v=cross(t.a,t.b,p)/t.denominator;
 return t.a.y+(t.b.y-t.a.y)*u+(t.c.y-t.a.y)*v;
 };
 const contains=(t,x,z)=>{
 const sign=Math.sign(t.denominator),p={x,z};
 return [cross(t.a,t.b,p),cross(t.b,t.c,p),cross(t.c,t.a,p)].every(n=>n*sign>=-1e-8);
 };
 function clip(subject,t){
 let polygon=subject;
 const sign=Math.sign(t.denominator),edges=[[t.a,t.b],[t.b,t.c],[t.c,t.a]];
 for(const [a,b] of edges){
 const output=[];if(!polygon.length)break;
 let previous=polygon.at(-1),dp=cross(a,b,previous)*sign;
 for(const current of polygon){
 const dc=cross(a,b,current)*sign,previousInside=dp>=-1e-8,currentInside=dc>=-1e-8;
 if(previousInside!==currentInside){
 const f=Math.max(0,Math.min(1,dp/(dp-dc)));
 output.push({x:previous.x+(current.x-previous.x)*f,z:previous.z+(current.z-previous.z)*f});
 }
 if(currentInside)output.push(current);
 previous=current;dp=dc;
 }
 polygon=output;
 }
 return polygon;
 }
 return {triangleCount:triangles.length,
 heightAt(x,z){
 if(!Number.isFinite(x)||!Number.isFinite(z))return null;
 for(const id of bins.get(key(Math.floor(x/binSize),Math.floor(z/binSize)))||[]){
 const t=triangles[id];if(contains(t,x,z))return height(t,x,z);
 }
 return null;
 },
 appendQuad(target,corners,offset){
 if(corners.length!==4||!Number.isFinite(offset)||corners.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.z)))throw Error('Invalid survey road ribbon');
 const minX=Math.min(...corners.map(p=>p.x)),maxX=Math.max(...corners.map(p=>p.x)),
  minZ=Math.min(...corners.map(p=>p.z)),maxZ=Math.max(...corners.map(p=>p.z)),candidates=new Set();
 for(let x=Math.floor(minX/binSize);x<=Math.floor(maxX/binSize);x++)
 for(let z=Math.floor(minZ/binSize);z<=Math.floor(maxZ/binSize);z++)
 for(const id of bins.get(key(x,z))||[])candidates.add(id);
 for(const id of candidates){
 const t=triangles[id];if(t.maxX<minX||t.minX>maxX||t.maxZ<minZ||t.minZ>maxZ)continue;
 const polygon=clip(corners,t);if(polygon.length<3)continue;
 for(let i=1;i+1<polygon.length;i++){
 const vertices=[polygon[0],polygon[i],polygon[i+1]];
 if(Math.abs(cross(...vertices))<1e-8)continue;
 for(const p of vertices)target.push(p.x,height(t,p.x,p.z)+offset,p.z);
 }
 }
 }
 };
}
