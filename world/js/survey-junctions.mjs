// Derived geometry from surveyed street endpoints, not surveyed pavement markings.
export function surfaceRoad(r){
 return Number.isFinite(r.width)&&r.width>=2&&r.width<=80&&r.levels.every(v=>v===null||Number(v)===0);
}
export function junctions(roads){
 const nodes=new Map();
 for(const r of roads){
 if(!surfaceRoad(r)||r.points.length<2)continue;
 for(const [p,q] of [[r.points[0],r.points[1]],[r.points.at(-1),r.points.at(-2)]]){
 const dx=q.x-p.x,dz=q.z-p.z,d=Math.hypot(dx,dz);if(d<.1)continue;
 const key=Math.round(p.x*2)+','+Math.round(p.z*2);
 let node=nodes.get(key);if(!node){node={x:p.x,z:p.z,arms:[]};nodes.set(key,node);}
 const arm={x:dx/d,z:dz/d,width:r.width,id:r.sourceId??r.id};
 if(!node.arms.some(a=>a.x*arm.x+a.z*arm.z>.98))node.arms.push(arm);
 }
 }
 return [...nodes.values()].filter(n=>n.arms.length>=3).map(n=>({...n,radius:Math.min(20,Math.max(...n.arms.map(a=>a.width/2)))}));
}
