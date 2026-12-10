import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {loadPilot,loadTile,toWorld,toLonLat,inside,ownedTileData} from './nyc-survey.mjs';
import {terrainPatch} from './nyc-terrain.mjs';
import {facadeStyle,foundationHeights,facadeOutwardSign} from './survey-architecture.mjs';
import {junctions,surfaceRoad} from './survey-junctions.mjs';
import {prepareTile} from './survey-worker-client.mjs';
import {buildInstanceTileIndex} from './survey-instance-index.mjs';
import {tileAt} from './nyc-survey.mjs';
const boroughIndices=new WeakMap();
function boroughIndex(group){
 if(!boroughIndices.has(group)){
 const meshes=[];group.traverse(mesh=>{if(mesh.isInstancedMesh&&mesh.name.startsWith('BoroughBuildings:'))meshes.push(mesh);});
 const promise=buildInstanceTileIndex(meshes,(x,z)=>tileAt(...toLonLat(x,z))?.id).catch(e=>{boroughIndices.delete(group);throw e;});boroughIndices.set(group,promise);
 }
 return boroughIndices.get(group);
}
import {estimateResources,detailVisible} from './ugn-gpu-budget.mjs';
import {loadSignalLocations,signalsInTile} from './nyc-signals.mjs';
// Opt-in survey preview; normal world unchanged on data/geometry failure.
export async function buildSurveyPilot(scene,boroughs,name,{profile=null}={}){
 const prepared=typeof name==='string'?null:await prepareTile(name).catch(error=>{if(error.code==='EMPTY_TILE'||error.code==='UNRENDERABLE_TILE')throw error;console.warn('Survey worker unavailable',error.message);return null;});
 const raw=prepared?.raw??(typeof name==='string'?await loadPilot(name):await loadTile(name));
 const data=prepared?.data??(typeof name==='string'?raw:ownedTileData(raw,name));
 const indexed=typeof name==='string'?null:(await boroughIndex(boroughs.group)).get(name.id)||[];
 const group=new THREE.Group();group.name='UGNSurveyPilot';
 const isLand=(x,z)=>{const l=boroughs.landAt(x,z);return !!l&&!l.filler&&['brooklyn','queens','bronx','si','upper'].includes(l.borough);};
 const groundAt=(x,z)=>{const y=isLand(x,z)?boroughs.surveyTerrain?.sample(x,z):null;return Number.isFinite(y)?Math.max(0,y):null;};
 const baseAt=(x,z)=>groundAt(x,z)??0;
 if(boroughs.surveyTerrain){const patch=terrainPatch({bounds:data.bounds},groundAt,isLand,16);if(patch.indices.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(patch.points.flatMap(p=>[p.x,p.y??0,p.z]),3));g.setIndex(patch.indices);g.computeVertexNormals();group.add(new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0x52544b,roughness:1,side:THREE.DoubleSide})));}}
 const geos=[],colliders=[],roadPositions=[],sidewalkPositions=[],labels=new Set();
 const facadePositions=[],facadeColors=[];
 const facadeLimit=Math.min(3*1024*1024,Math.floor((profile?.maxTileBytes??24*1024*1024)/4));
 let detailMesh=null;
 const lampPoles=[],lampHeads=[],bins=[],markings=[],signalPoles=[],signalHeads=[],debris=[];
 const aftermath=new THREE.Group();aftermath.name='ExtinctionDebris';aftermath.visible=false;group.add(aftermath);
 const wallColor=new THREE.Color();
 let lastYield=performance.now();
 async function yieldIfNeeded(){if(performance.now()-lastYield>8){await new Promise(resolve=>setTimeout(resolve,0));lastYield=performance.now();}}
 try{
 for(const b of data.buildings)for(const polygon of b.polygons){
 await yieldIfNeeded();
 const {outer,holes}=polygon;
 const style=facadeStyle(b);
 const {base,bottom}=foundationHeights(outer.map(p=>baseAt(p.x,p.z)));
 const shape=new THREE.Shape(outer.map(p=>new THREE.Vector2(p.x,-p.z)));
 for(const h of holes)shape.holes.push(new THREE.Path(h.map(p=>new THREE.Vector2(p.x,-p.z))));
 const g=new THREE.ExtrudeGeometry(shape,{depth:b.height+base-bottom,bevelEnabled:false,curveSegments:1});g.rotateX(-Math.PI/2);g.translate(0,bottom,0);
 const normals=g.attributes.normal,positions=g.attributes.position,colors=new Float32Array(positions.count*3),color=new THREE.Color();
 for(let i=0;i<positions.count;i++){
 const roof=normals.getY(i)>.7; color.set(roof?style.roof:style.wall);
 // Slight variation by wall orientation and masonry course, with identical color on shared vertices.
 const shade=roof?1:(positions.getY(i)<base+.25?.72:.91+.09*Math.abs(normals.getX(i)));
 color.multiplyScalar(shade);colors[i*3]=color.r;colors[i*3+1]=color.g;colors[i*3+2]=color.b;
 }
 g.setAttribute('color',new THREE.BufferAttribute(colors,3));geos.push(g);
 // Inferred architectural detailing: deterministic windows following actual footprint edges.
 const floorCount=Math.min(60,Math.max(0,Math.floor((b.height-1)/style.floorHeight)));
 facadeDetail: for(const ring of [outer,...holes]){
 const sign=facadeOutwardSign(ring,ring!==outer);if(!sign)continue;
 for(let i=0;i<ring.length;i++){
 const a=ring[i],q=ring[(i+1)%ring.length],dx=q.x-a.x,dz=q.z-a.z,len=Math.hypot(dx,dz);
 if(len<3)continue;
 const bays=Math.min(40,Math.floor(len/2.7));
 for(let f=0;f<floorCount;f++)for(let j=0;j<bays;j++){
 const k=(j+.5)/bays,wx=a.x+dx*k,wz=a.z+dz*k,y=base+1.6+f*style.floorHeight;
 if(y+1.05>base+b.height)continue;
 const tall=b.height>=45,halfWindow=Math.min(len/bays*.35,tall?.88:.55+(style.seed%4)*.07),ux=dx/len*halfWindow,uz=dz/len*halfWindow;
 // Only the outward-facing offset is needed; preserve courtyards and free detail budget.
 if((facadePositions.length+facadeColors.length+36)*4>facadeLimit)break facadeDetail;
 const x=wx-dz/len*.025*sign,z=wz+dx/len*.025*sign;
 // Inferred commercial/residential window proportions; no extra geometry or material.
 const halfHeight=tall?.92:(f===0?.83:.62+(style.seed%5)*.045);
 facadePositions.push(x-ux,y-halfHeight,z-uz,x+ux,y-halfHeight,z+uz,x+ux,y+halfHeight,z+uz,x-ux,y-halfHeight,z-uz,x+ux,y+halfHeight,z+uz,x-ux,y+halfHeight,z-uz);
 wallColor.set(((f*13+j*7+i*3+style.seed)%11===0)?0x655f54:(b.height>=45?0x34464e:0x26343b));
 wallColor.multiplyScalar(.92+((style.seed+f*3+j*5)%9)*.02);
 for(let n=0;n<6;n++)facadeColors.push(wallColor.r,wallColor.g,wallColor.b);
 }
 }
 }
 const xs=outer.map(p=>p.x),zs=outer.map(p=>p.z);
 colliders.push({minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs),minY:bottom,maxY:base+b.height,polygon});
 }
 if(geos.length){const merged=mergeGeometries(geos,false);if(!merged)throw Error('Cannot merge surveyed footprints');
 const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9});
 group.add(new THREE.Mesh(merged,mat));}
 if(facadePositions.length){const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(facadePositions,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(facadeColors,3));detailMesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}));group.add(detailMesh); }
 // Surveyed centerlines and widths, rendered as flat surface ribbons. Elevated roads need terrain/bridge integration first.
 function strip(target,a,b,lo,hi,y){
 const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(len<0.01)return;
 const nx=-dz/len,nz=dx/len;
 const p=(v,o)=>{const x=v.x+nx*o,z=v.z+nz*o;return [x,baseAt(x,z)+y,z];};
 const steps=Math.max(1,Math.ceil(len/8));for(let k=0;k<steps;k++){const at=t=>({x:a.x+dx*t,z:a.z+dz*t});const u=at(k/steps),v=at((k+1)/steps);target.push(...p(u,lo),...p(v,lo),...p(v,hi),...p(u,lo),...p(v,hi),...p(u,hi));}
 }
 for(const road of data.streets){
 await yieldIfNeeded();
 if(!surfaceRoad(road))continue;
 const half=road.width/2;
 for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i];
 strip(roadPositions,a,b,-half,half,0.16);
 strip(sidewalkPositions,a,b,-half-1.8,-half,0.19);
 strip(sidewalkPositions,a,b,half,half+1.8,0.19);
 const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
 if(len<.01)continue;
 if(road.width>=5){for(let d=5;d+2<len;d+=12){const p={x:a.x+dx*d/len,z:a.z+dz*d/len},q={x:a.x+dx*(d+2)/len,z:a.z+dz*(d+2)/len};strip(markings,p,q,-.055,.055,.175);}}
 // Generated roadside furniture uses fixed spacing, not claimed surveyed locations.
 if(road.name&&road.width>=4&&len>=12){for(let d=10;d<len-4;d+=32){const x=a.x+dx*d/len-dz/len*(half+1.2),z=a.z+dz*d/len+dx/len*(half+1.2);lampPoles.push([x,baseAt(x,z)+3,z]);lampHeads.push([x,baseAt(x,z)+6.05,z]);if(lampPoles.length%4===0){const bx=x+dx/len*1.5,bz=z+dz/len*1.5;bins.push([bx,baseAt(bx,bz)+.45,bz]);if(lampPoles.length%8===0)debris.push([bx+.45,baseAt(bx+.45,bz)+.12,bz]);}}}

 }
 if(road.name&&!labels.has(road.name)&&labels.size<Math.min(48,profile?.core===false?24:48)){
 const a=road.points[0],b=road.points[1],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
 if(len<5)continue;
 labels.add(road.name);
 const x=(a.x+b.x)/2-dz/len*(half+1),z=(a.z+b.z)/2+dx/len*(half+1);
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#176749';ctx.fillRect(0,0,512,96);ctx.strokeStyle='#f4f1df';ctx.lineWidth=5;ctx.strokeRect(3,3,506,90);ctx.fillStyle='white';ctx.font='bold 35px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(road.name,256,48,480);
 const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
 const sign=new THREE.Sprite(new THREE.SpriteMaterial({map:tex}));sign.position.set(x,baseAt(x,z)+3.1,z);sign.scale.set(3.5,.66,1);group.add(sign);
 const pole=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,3,6),new THREE.MeshStandardMaterial({color:0x626966}));pole.position.set(x,baseAt(x,z)+1.5,z);group.add(pole);
 }
 }
 // Join surveyed surface-road approaches at shared endpoints. The pavement shape is inferred.
 for(const j of junctions(raw.streets)){
 if(!inside(toLonLat(j.x,j.z),data.bounds)||!isLand(j.x,j.z))continue;
 for(let k=0;k<16;k++){
 const a=k*Math.PI/8,b=(k+1)*Math.PI/8;
 const point=angle=>{const x=j.x+Math.cos(angle)*j.radius,z=j.z+Math.sin(angle)*j.radius;return [x,baseAt(x,z)+.205,z];};
 roadPositions.push(j.x,baseAt(j.x,j.z)+.205,j.z,...point(a),...point(b));
 }
 }
 function surface(positions,color){if(!positions.length)return;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();group.add(new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,roughness:1})));}
 surface(roadPositions,0x383b3b);surface(sidewalkPositions,0x99958c);surface(markings,0xbeb9a4);
 function props(positions,geo,mat,parent=group){if(!positions.length){geo.dispose();mat.dispose();return;}const mesh=new THREE.InstancedMesh(geo,mat,positions.length),m=new THREE.Matrix4();positions.forEach(([x,y,z],i)=>{m.makeTranslation(x,y,z);mesh.setMatrixAt(i,m);});mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();parent.add(mesh);}
 props(lampPoles,new THREE.CylinderGeometry(.065,.1,6,7),new THREE.MeshStandardMaterial({color:0x51575a,roughness:.72}));
 props(lampHeads,new THREE.BoxGeometry(.48,.16,.25),new THREE.MeshStandardMaterial({color:0xbcb8a1,roughness:.5}));
 props(bins,new THREE.CylinderGeometry(.28,.25,.9,8),new THREE.MeshStandardMaterial({color:0x33433a,roughness:.85}));
 async function addSignals(){
 try{
 const locations=signalsInTile(await loadSignalLocations(),data.bounds);
 if(disposed)return;
 for(const p of locations){await yieldIfNeeded();if(disposed)return;if(!isLand(p.x,p.z))continue;
 // Dataset points identify intersections, not individual pole locations. Place an inferred roadside pole
 // on the nearest sampled street side rather than misrepresenting the intersection centroid as a pole.
 let best=null;
 for(const road of data.streets){if(!(road.width>=4&&road.width<=80))continue;for(let i=1;i<road.points.length;i++){
 const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,ll=dx*dx+dz*dz;if(ll<1)continue;
 const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/ll)),x=a.x+t*dx,z=a.z+t*dz,d=Math.hypot(p.x-x,p.z-z);
 if(!best||d<best.d)best={d,x:x-dz/Math.sqrt(ll)*(road.width/2+1.1),z:z+dx/Math.sqrt(ll)*(road.width/2+1.1)};
 }}
 if(!best||best.d>35||!isLand(best.x,best.z))continue;
 const y=baseAt(best.x,best.z);signalPoles.push([best.x,y+2.3,best.z]);signalHeads.push([best.x,y+4.3,best.z]);
 }
 props(signalPoles,new THREE.CylinderGeometry(.07,.09,4.6,8),new THREE.MeshStandardMaterial({color:0x626663,roughness:.8}));
 props(signalHeads,new THREE.BoxGeometry(.31,.92,.28),new THREE.MeshStandardMaterial({color:0x292c2a,roughness:.75}));
 group.updateMatrixWorld(true);
 }catch(e){console.warn('Official signal locations unavailable',e.message);}
 }
 props(debris,new THREE.BoxGeometry(.68,.24,.42),new THREE.MeshStandardMaterial({color:0x67564a,roughness:1}),aftermath);
 // Build detached, then admit the complete tile to the resource budget before any GPU upload.
 const matrix=new THREE.Matrix4(),changes=[];
 const center=toWorld(...data.center);
 let disposed=false,attached=false;
 function dispose(){
 if(disposed)return;disposed=true;
 const dirty=new Set();for(const [mesh,i,original] of changes){mesh.setMatrixAt(i,original);dirty.add(mesh);}for(const mesh of dirty)mesh.instanceMatrix.needsUpdate=true;
 if(attached)scene.remove(group);
 const geometries=new Set(),materials=new Set(),textures=new Set();
 group.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.isInstancedMesh)o.dispose?.();for(const m of (Array.isArray(o.material)?o.material:[o.material]))if(m){materials.add(m);for(const t of Object.values(m))if(t?.isTexture)textures.add(t);}});
 for(const t of textures)t.dispose();for(const m of materials)m.dispose();for(const g of geometries)g.dispose();
 }
 const resource=estimateResources(group);
 // Reserve space for optional signal instances and their buffers before attaching.
 resource.bytes+=256*1024;
 return {colliders,center,data,groundAt,resource,source:prepared?.source??'live',attach(){
 if(disposed||attached)return;attached=true;
 if(indexed){for(const [mesh,i] of indexed){mesh.getMatrixAt(i,matrix);const p=matrix.elements;if(inside(toLonLat(p[12],p[14]),data.bounds))changes.push([mesh,i,matrix.clone()]);}}
 else boroughs.group.traverse(mesh=>{
 if(!mesh.isInstancedMesh||!mesh.name.startsWith('BoroughBuildings:'))return;
 for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);const p=matrix.elements;if(inside(toLonLat(p[12],p[14]),data.bounds))changes.push([mesh,i,matrix.clone()]);}
 });
 const zero=new THREE.Matrix4().makeScale(0.001,0.001,0.001);zero.setPosition(0,-10000,0);
 const dirty=new Set();for(const [mesh,i] of changes){mesh.setMatrixAt(i,zero);dirty.add(mesh);}for(const mesh of dirty)mesh.instanceMatrix.needsUpdate=true;
 scene.add(group);group.updateMatrixWorld(true);void addSignals();
 },setLOD(pos){if(detailMesh)detailMesh.visible=detailVisible(Math.hypot(pos.x-center.x,pos.y||0,pos.z-center.z),detailMesh.visible);},setExtinction(enabled){aftermath.visible=enabled;},dispose};
 }finally{for(const geo of geos)geo.dispose();}
}
