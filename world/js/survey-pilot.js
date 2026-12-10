import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {loadPilot,loadTile,toWorld,toLonLat,inside} from './nyc-survey.mjs';
// Opt-in survey preview; normal world unchanged on data/geometry failure.
export async function buildSurveyPilot(scene,boroughs,name){
 const data=typeof name==='string'?await loadPilot(name):await loadTile(name);
 const group=new THREE.Group();group.name='UGNSurveyPilot';
 const geos=[],colliders=[],roadPositions=[],sidewalkPositions=[],labels=new Set();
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
 if(geos.length){const merged=mergeGeometries(geos,false);if(!merged)throw Error('Cannot merge surveyed footprints');
 const mat=new THREE.MeshStandardMaterial({color:0x817c75,roughness:0.9});
 group.add(new THREE.Mesh(merged,mat));}
 // Surveyed centerlines and widths, rendered as flat surface ribbons. Elevated roads need terrain/bridge integration first.
 function strip(target,a,b,lo,hi,y){
 const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(len<0.01)return;
 const nx=-dz/len,nz=dx/len;
 const p=(v,o)=>[v.x+nx*o,y,v.z+nz*o];
 target.push(...p(a,lo),...p(b,lo),...p(b,hi),...p(a,lo),...p(b,hi),...p(a,hi));
 }
 for(const road of data.streets){
 if(!Number.isFinite(road.width)||road.width<2||road.width>80||road.levels.some(v=>v!==null&&Number(v)!==0))continue;
 const half=road.width/2;
 for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i];
 strip(roadPositions,a,b,-half,half,0.16);
 strip(sidewalkPositions,a,b,-half-1.8,-half,0.19);
 strip(sidewalkPositions,a,b,half,half+1.8,0.19);
 }
 if(road.name&&!labels.has(road.name)&&labels.size<80){
 const a=road.points[0],b=road.points[1],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
 if(len<5)continue;
 labels.add(road.name);
 const x=(a.x+b.x)/2-dz/len*(half+1),z=(a.z+b.z)/2+dx/len*(half+1);
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#176749';ctx.fillRect(0,0,512,96);ctx.strokeStyle='#f4f1df';ctx.lineWidth=5;ctx.strokeRect(3,3,506,90);ctx.fillStyle='white';ctx.font='bold 35px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(road.name,256,48,480);
 const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
 const sign=new THREE.Sprite(new THREE.SpriteMaterial({map:tex}));sign.position.set(x,3.1,z);sign.scale.set(3.5,.66,1);group.add(sign);
 const pole=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,3,6),new THREE.MeshStandardMaterial({color:0x626966}));pole.position.set(x,1.5,z);group.add(pole);
 }
 }
 function surface(positions,color){if(!positions.length)return;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();group.add(new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,roughness:1})));}
 surface(roadPositions,0x383b3b);surface(sidewalkPositions,0x99958c);
 // Remove generic scenery inside the surveyed window only after both datasets and geometry have succeeded.
 const matrix=new THREE.Matrix4(),changes=[];
 boroughs.group.traverse(mesh=>{
 if(!mesh.isInstancedMesh||!mesh.name.startsWith('BoroughBuildings:'))return;
 for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);const p=matrix.elements;if(inside(toLonLat(p[12],p[14]),data.bounds))changes.push([mesh,i,matrix.clone()]);}
 });
 const zero=new THREE.Matrix4().makeScale(0.001,0.001,0.001);zero.setPosition(0,-10000,0);
 for(const [mesh,i] of changes){mesh.setMatrixAt(i,zero);mesh.instanceMatrix.needsUpdate=true;}
 scene.add(group);
 // Ground elevations are retained in data but not applied to the upstream flat outer-borough terrain.
 const center=toWorld(...data.center);
 let disposed=false;
 return {colliders,center,data,hidden:changes.length,dispose(){
 if(disposed)return;disposed=true;
 for(const [mesh,i,original] of changes){mesh.setMatrixAt(i,original);mesh.instanceMatrix.needsUpdate=true;}
 scene.remove(group);group.traverse(o=>{o.geometry?.dispose();if(o.material){o.material.map?.dispose();o.material.dispose();}});
 }};
 }finally{for(const geo of geos)geo.dispose();}
}
