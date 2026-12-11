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
