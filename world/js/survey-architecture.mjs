// Deterministic architectural approximation, not a survey of facade finishes.
// Geometry dimensions and locations remain those of the source building polygons.
export function facadeStyle(building){
 const id=String(building.sourceId??building.id??building.bin??'unknown');
 let seed=2166136261;
 for(let i=0;i<id.length;i++)seed=Math.imul(seed^id.charCodeAt(i),16777619)>>>0;
 const palette=[0x805748,0xa18b70,0x9b8475,0x806b5e,0xb2ada2,0x776d66,0x997b63,0x777c7b];
 const tall=building.height>=45;
 return {wall:tall?[0x8d9291,0x818b90,0xb0aaa0,0x787b7a][seed%4]:palette[seed%palette.length],roof:[0x625e58,0x42484a,0x827c71,0x554f49][(seed>>>8)%4],floorHeight:tall?3.55:3.15,seed};
}
// Generate a common base and foundation that reaches the lowest known ground sample.
// This avoids floating surveyed footprints on a sloping raster.
export function foundationHeights(samples){
 const valid=samples.filter(Number.isFinite);
 if(!valid.length)return {base:0,bottom:0};
 const low=Math.min(...valid),high=Math.max(...valid);
 return {base:high,bottom:low-.3};
}

// The left normal (-dz,dx) points inward for a counterclockwise x/z ring.
// For a courtyard hole, the visible surface faces the hole's interior.
export function facadeOutwardSign(ring,hole=false){
 if(!Array.isArray(ring)||ring.length<3)return 0;
 const ox=ring[0].x,oz=ring[0].z;let area=0;
 for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length];area+=(a.x-ox)*(b.z-oz)-(b.x-ox)*(a.z-oz);}
 if(!Number.isFinite(area)||Math.abs(area)<1e-8)return 0;
 return Math.sign(area)*(hole?1:-1);
}
