import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {loadPilot,toWorld,toLonLat,inside} from './nyc-survey.mjs';
// Opt-in survey preview; normal world unchanged on data/geometry failure.
export async function buildSurveyPilot(scene,boroughs,name){
 const data=await loadPilot(name);
 const group=new THREE.Group();group.name='UGNSurveyPilot';
 const geos=[],colliders=[],roadPositions=[];
 try{
 for(const b of data.buildings)for(const polygon of b.polygons){
 const {outer,holes}=polygon;
 const shape=new THREE.Shape(outer.map(p=>new THREE.Vector2(p.x,-p.z)));
 for(const h of holes)shape.holes.push(new THREE.Path(h.map(p=>new THREE.Vector2(p.x,-p.z))));
 const g=new THREE.ExtrudeGeometry(shape,{depth:b.height,bevelEnabled:false,curveSegments:1});g.rotateX(-Math.PI/2);
 geos.push(g);
 const xs=outer.map(p=>p.x),zs=outer.map(p=>p.z);
 colliders.push({minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs),minY:0,maxY:b.height,polygon});
 }
 const merged=mergeGeometries(geos,false);if(!merged)throw Error('Cannot merge surveyed footprints');
 const mat=new THREE.MeshStandardMaterial({color:0x817c75,roughness:0.9});
 group.add(new THREE.Mesh(merged,mat));
 for(const road of data.streets)for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i];roadPositions.push(a.x,0.3,a.z,b.x,0.3,b.z);}
 const lineGeo=new THREE.BufferGeometry();lineGeo.setAttribute('position',new THREE.Float32BufferAttribute(roadPositions,3));
 group.add(new THREE.LineSegments(lineGeo,new THREE.LineBasicMaterial({color:0xe8b16c})));
 // Remove generic scenery inside the surveyed window only after both datasets and geometry have succeeded.
 const matrix=new THREE.Matrix4(),changes=[];
 boroughs.group.traverse(mesh=>{
 if(!mesh.isInstancedMesh||!mesh.name.startsWith('BoroughBuildings:'))return;
 for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);const p=matrix.elements;if(inside(toLonLat(p[12],p[14]),data.bounds))changes.push([mesh,i]);}
 });
 const zero=new THREE.Matrix4().makeScale(0.001,0.001,0.001);zero.setPosition(0,-10000,0);
 for(const [mesh,i] of changes){mesh.setMatrixAt(i,zero);mesh.instanceMatrix.needsUpdate=true;}
 scene.add(group);
 // Ground elevations are retained in data but not applied to the upstream flat outer-borough terrain.
 const center=toWorld(...data.center);
 return {colliders,center,data,hidden:changes.length};
 }finally{for(const geo of geos)geo.dispose();}
}
