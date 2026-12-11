import * as THREE from 'three/webgpu';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {loadPilot,loadTile,toWorld,toLonLat,inside,ownedTileData,canonicalOfflineTile} from './nyc-survey.mjs';
import {surveyGroundPatch,createSurveySurface} from './survey-ground.mjs';
import {loadSignalLocations,signalsInTile} from './nyc-signals.mjs';
import {isSurfaceRoad} from './nyc-street-types.mjs';
// Opt-in survey preview; normal world unchanged on data/geometry failure.
export async function buildSurveyPilot(scene,boroughs,name){
 const raw=typeof name==='string'?await loadPilot(name):await loadTile(name);
 const tile=typeof name==='string'?canonicalOfflineTile(raw):name;
 const data=tile?ownedTileData(raw,tile):raw;
 const roadsOnly=data.coverage==='roads-only';
 // Canonical centerlines remain in data.streets for audit. Source segments in
 // surfaceStreets retain the width halo needed to pave across tile borders;
 // clipping against this tile's cover triangles owns the actual surface.
 const renderedStreets=roadsOnly&&Array.isArray(data.surfaceStreets)?data.surfaceStreets:data.streets;
 const group=new THREE.Group();group.name='UGNSurveyPilot';
 const isLand=(x,z)=>{const l=boroughs.landAt(x,z);return !!l&&!l.filler&&['brooklyn','queens','bronx','si','upper'].includes(l.borough);};
 const sampledGroundAt=(x,z)=>{const y=isLand(x,z)?boroughs.surveyTerrain?.sample(x,z):null;return Number.isFinite(y)?Math.max(0,y):null;};
 // A real street must not be drawn on top of an unrelated procedural street grid.
 // Keep the baseline elevation where the DEM has no sample and leave water open.
 const patch=surveyGroundPatch({bounds:data.bounds},sampledGroundAt,isLand);
 const roadSurface=roadsOnly?createSurveySurface(patch):null;
 const groundAt=roadsOnly?(x,z)=>roadSurface.heightAt(x,z):sampledGroundAt;
 const baseAt=(x,z)=>groundAt(x,z)??0;
 if(patch.indices.length){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(patch.points.flatMap(p=>[p.x,(p.y??0)+.04,p.z]),3));
  g.setIndex(patch.indices);g.computeVertexNormals();
  const cover=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0x52544b,roughness:1,side:THREE.DoubleSide}));
  cover.name='SurveyGroundCover';group.add(cover);
 }
 const missingHeightFootprints=data.missingHeightFootprints||[];
 group.userData.survey={bounds:data.bounds,center:data.center,source:data.source||'live',
  dataSource:data.dataSource||null,buildings:data.buildings.length,streets:renderedStreets.length,
  canonicalStreetRecords:data.streets.length,
  coverage:roadsOnly?'roads-only':'buildings-and-streets',buildingCoverageComplete:false,
  groundSurface:roadsOnly?'retained-cover-triangles':'resampled-dem',
  roadSurface:roadsOnly?'cover-triangle-offsets':'resampled-dem-offsets',
  measuredBuildings:data.buildings.length,missingHeights:data.missingHeights||0,
  retainedMissingHeightFootprints:missingHeightFootprints.length,missingHeightOutlineRings:0,
  groundTriangles:patch.indices.length/3};
 const geos=[],colliders=[],roadPositions=[],sidewalkPositions=[],labels=new Set();
 const facadePositions=[],facadeColors=[];
 const lampPoles=[],lampHeads=[],bins=[],markings=[],signalPoles=[],signalHeads=[],debris=[];
 const aftermath=new THREE.Group();aftermath.name='ExtinctionDebris';aftermath.visible=false;group.add(aftermath);
 const wallColor=new THREE.Color();
 try{
 // The footprint is surveyed even when the source does not report a usable roof height.
 // Keep each exterior and courtyard boundary at terrain level; do not invent a building volume.
 for(const footprint of missingHeightFootprints)for(const polygon of footprint.polygons){
 for(const [ringIndex,ring] of [polygon.outer,...polygon.holes].entries()){
 const points=[];
 for(let i=0;i<ring.length;i++){
 const a=ring[i],b=ring[(i+1)%ring.length],dx=b.x-a.x,dz=b.z-a.z;
 const length=Math.hypot(dx,dz);if(length<1e-7)continue;
 const steps=Math.max(1,Math.ceil(length/8));
 for(let j=0;j<steps;j++){const t=j/steps,x=a.x+dx*t,z=a.z+dz*t;points.push(new THREE.Vector3(x,baseAt(x,z)+.075,z));}
 }
 if(points.length<3)continue;
 const line=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
  new THREE.LineBasicMaterial({color:0xb4a584,depthTest:true,depthWrite:false}));
 line.name='SurveyFootprintWithoutHeight';
 line.userData.survey={sourceId:footprint.sourceId??footprint.id,height:null,
  reason:footprint.reason||'missing-height',boundary:ringIndex===0?'exterior':'hole'};
 group.add(line);group.userData.survey.missingHeightOutlineRings++;
 }
 }
 for(const b of data.buildings)for(const polygon of b.polygons){
 const {outer,holes}=polygon;
 const base=baseAt(outer[0].x,outer[0].z);
 const shape=new THREE.Shape(outer.map(p=>new THREE.Vector2(p.x,-p.z)));
 for(const h of holes)shape.holes.push(new THREE.Path(h.map(p=>new THREE.Vector2(p.x,-p.z))));
 const g=new THREE.ExtrudeGeometry(shape,{depth:b.height,bevelEnabled:false,curveSegments:1});g.rotateX(-Math.PI/2);g.translate(0,base,0);
 geos.push(g);
 // Inferred architectural detailing: deterministic windows following actual footprint edges.
 const floorCount=Math.min(60,Math.max(0,Math.floor((b.height-1)/3.25)));
 for(const ring of [outer,...holes])for(let i=0;i<ring.length;i++){
 const a=ring[i],q=ring[(i+1)%ring.length],dx=q.x-a.x,dz=q.z-a.z,len=Math.hypot(dx,dz);
 if(len<3)continue;
 const bays=Math.min(40,Math.floor(len/2.7));
 for(let f=0;f<floorCount;f++)for(let j=0;j<bays;j++){
 const k=(j+.5)/bays,wx=a.x+dx*k,wz=a.z+dz*k,y=base+1.6+f*3.25;
 if(y+1.05>base+b.height)continue;
 const ux=dx/len*.65,uz=dz/len*.65;
 // Draw both face offsets; the building's opaque walls occlude the interior one.
 for(const sign of [-1,1]){
 const x=wx-dz/len*.025*sign,z=wz+dx/len*.025*sign;
 facadePositions.push(x-ux,y-.72,z-uz,x+ux,y-.72,z+uz,x+ux,y+.72,z+uz,x-ux,y-.72,z-uz,x+ux,y+.72,z+uz,x-ux,y+.72,z-uz);
 wallColor.set(((f*13+j*7+i*3)%11===0)?0x655f54:0x26343b);
 for(let n=0;n<6;n++)facadeColors.push(wallColor.r,wallColor.g,wallColor.b);
 }
 }
 }
 const xs=outer.map(p=>p.x),zs=outer.map(p=>p.z);
 colliders.push({minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs),minY:base,maxY:base+b.height,polygon});
 }
 if(geos.length){const merged=mergeGeometries(geos,false);if(!merged)throw Error('Cannot merge surveyed footprints');
 const mat=new THREE.MeshStandardMaterial({color:0x817c75,roughness:0.9});
 group.add(new THREE.Mesh(merged,mat));}
 if(facadePositions.length){const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(facadePositions,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(facadeColors,3));group.add(new THREE.Mesh(geo,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}))); }
 // Surveyed centerlines and widths, rendered as flat surface ribbons. Elevated roads need terrain/bridge integration first.
 function strip(target,a,b,lo,hi,y){
 const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);if(len<0.01)return;
 const nx=-dz/len,nz=dx/len;
 const p=(t,o)=>({x:a.x+dx*t+nx*o,z:a.z+dz*t+nz*o});
 const steps=Math.max(1,Math.ceil(len/8)),across=Math.max(1,Math.ceil((hi-lo)/8));
 for(let k=0;k<steps;k++)for(let j=0;j<across;j++){
 const u=k/steps,v=(k+1)/steps,l=lo+(hi-lo)*j/across,h=lo+(hi-lo)*(j+1)/across;
 const corners=[p(u,l),p(v,l),p(v,h),p(u,h)];
 // A source centerline is not permission to fill water. Probe the complete
 // small ribbon cell, including its interior, before adding pavement or curb.
 const probes=[...corners,p((u+v)/2,l),p((u+v)/2,h),p(u,(l+h)/2),p(v,(l+h)/2),p((u+v)/2,(l+h)/2)];
 if(!probes.every(q=>isLand(q.x,q.z)))continue;
 if(roadSurface){roadSurface.appendQuad(target,corners,y-.04);continue;}
 const vertices=corners.map(q=>[q.x,baseAt(q.x,q.z)+y,q.z]);
 target.push(...vertices[0],...vertices[1],...vertices[2],...vertices[0],...vertices[2],...vertices[3]);
 }
 }
 for(const road of renderedStreets){
 if(!isSurfaceRoad(road))continue;
 const half=road.width/2;
 for(let i=1;i<road.points.length;i++){const a=road.points[i-1],b=road.points[i];
 strip(roadPositions,a,b,-half,half,0.16);
 strip(sidewalkPositions,a,b,-half-1.8,-half,0.19);
 strip(sidewalkPositions,a,b,half,half+1.8,0.19);
 const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
 if(len<.01)continue;
 if(road.width>=5){for(let d=5;d+2<len;d+=12){const p={x:a.x+dx*d/len,z:a.z+dz*d/len},q={x:a.x+dx*(d+2)/len,z:a.z+dz*(d+2)/len};strip(markings,p,q,-.055,.055,.175);}}
 // Generated roadside furniture uses fixed spacing, not claimed surveyed locations.
 if(!roadsOnly&&road.name&&road.width>=4&&len>=12){for(let d=10;d<len-4;d+=32){const x=a.x+dx*d/len-dz/len*(half+1.2),z=a.z+dz*d/len+dx/len*(half+1.2);if(!isLand(x,z))continue;lampPoles.push([x,baseAt(x,z)+3,z]);lampHeads.push([x,baseAt(x,z)+6.05,z]);if(lampPoles.length%4===0){const bx=x+dx/len*1.5,bz=z+dz/len*1.5;if(isLand(bx,bz))bins.push([bx,baseAt(bx,bz)+.45,bz]);if(lampPoles.length%8===0&&isLand(bx+.45,bz))debris.push([bx+.45,baseAt(bx+.45,bz)+.12,bz]);}}}

 }
 if(!roadsOnly&&road.name&&!labels.has(road.name)&&labels.size<80){
 const a=road.points[0],b=road.points[1],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
 if(len<5)continue;
 const x=(a.x+b.x)/2-dz/len*(half+1),z=(a.z+b.z)/2+dx/len*(half+1);
 if(!isLand(x,z))continue;
 labels.add(road.name);
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#176749';ctx.fillRect(0,0,512,96);ctx.strokeStyle='#f4f1df';ctx.lineWidth=5;ctx.strokeRect(3,3,506,90);ctx.fillStyle='white';ctx.font='bold 35px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(road.name,256,48,480);
 const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
 const sign=new THREE.Sprite(new THREE.SpriteMaterial({map:tex}));sign.position.set(x,baseAt(x,z)+3.1,z);sign.scale.set(3.5,.66,1);group.add(sign);
 const pole=new THREE.Mesh(new THREE.CylinderGeometry(.045,.045,3,6),new THREE.MeshStandardMaterial({color:0x626966}));pole.position.set(x,baseAt(x,z)+1.5,z);group.add(pole);
 }
 }
 if(roadsOnly&&!roadPositions.length){
 // Do not erase scenery for a road tile whose supported centerlines produce
 // no land pavement (for example, an edge tile lying entirely in water).
 group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
 const error=Error('Road survey has no supported land surface');error.code='NO_LAND_ROADS';throw error;
 }
 function surface(positions,color){if(!positions.length)return;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();group.add(new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,roughness:1})));}
 surface(roadPositions,0x383b3b);surface(sidewalkPositions,0x99958c);surface(markings,0xbeb9a4);
 group.userData.survey.roadTriangles=roadPositions.length/9;
 function props(positions,geo,mat,parent=group){if(!positions.length){geo.dispose();mat.dispose();return;}const mesh=new THREE.InstancedMesh(geo,mat,positions.length),m=new THREE.Matrix4();positions.forEach(([x,y,z],i)=>{m.makeTranslation(x,y,z);mesh.setMatrixAt(i,m);});mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();parent.add(mesh);}
 props(lampPoles,new THREE.CylinderGeometry(.065,.1,6,7),new THREE.MeshStandardMaterial({color:0x51575a,roughness:.72}));
 props(lampHeads,new THREE.BoxGeometry(.48,.16,.25),new THREE.MeshStandardMaterial({color:0xbcb8a1,roughness:.5}));
 props(bins,new THREE.CylinderGeometry(.28,.25,.9,8),new THREE.MeshStandardMaterial({color:0x33433a,roughness:.85}));
 // Road-only packages attach without an unrelated external signal request or
 // generated furniture/textures. Detailed measured-building cells retain it.
 if(!roadsOnly)try{
 const locations=signalsInTile(await loadSignalLocations(),data.bounds);
 for(const p of locations){if(!isLand(p.x,p.z))continue;
 // Dataset points identify intersections, not individual pole locations. Place an inferred roadside pole
 // on the nearest sampled street side rather than misrepresenting the intersection centroid as a pole.
 let best=null;
 for(const road of data.streets){if(!isSurfaceRoad(road)||road.width<4)continue;for(let i=1;i<road.points.length;i++){
 const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z,ll=dx*dx+dz*dz;if(ll<1)continue;
 const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/ll)),x=a.x+t*dx,z=a.z+t*dz,d=Math.hypot(p.x-x,p.z-z);
 if(!best||d<best.d)best={d,x:x-dz/Math.sqrt(ll)*(road.width/2+1.1),z:z+dx/Math.sqrt(ll)*(road.width/2+1.1)};
 }}
 if(!best||best.d>35||!isLand(best.x,best.z))continue;
 const y=baseAt(best.x,best.z);signalPoles.push([best.x,y+2.3,best.z]);signalHeads.push([best.x,y+4.3,best.z]);
 }
 }catch(e){console.warn('Official signal locations unavailable',e.message);}
 props(signalPoles,new THREE.CylinderGeometry(.07,.09,4.6,8),new THREE.MeshStandardMaterial({color:0x626663,roughness:.8}));
 props(signalHeads,new THREE.BoxGeometry(.31,.92,.28),new THREE.MeshStandardMaterial({color:0x292c2a,roughness:.75}));
 props(debris,new THREE.BoxGeometry(.68,.24,.42),new THREE.MeshStandardMaterial({color:0x67564a,roughness:1}),aftermath);
 // Remove generic scenery only after the supported geometry has succeeded.
 // A road-only package has no measured buildings; do not imply it does.
 const matrix=new THREE.Matrix4(),changes=[];
 boroughs.group.traverse(mesh=>{
 if(!mesh.isInstancedMesh||!mesh.name.startsWith('BoroughBuildings:'))return;
 for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);const p=matrix.elements;if(isLand(p[12],p[14])&&inside(toLonLat(p[12],p[14]),data.bounds))changes.push([mesh,i,matrix.clone()]);}
 });
 const zero=new THREE.Matrix4().makeScale(0.001,0.001,0.001);zero.setPosition(0,-10000,0);
 for(const [mesh,i] of changes){mesh.setMatrixAt(i,zero);mesh.instanceMatrix.needsUpdate=true;}
 scene.add(group);group.updateMatrixWorld(true);
 // Surveyed elevation is applied only in streamed tiles.
 const center=toWorld(...data.center);
 let disposed=false;
 return {colliders,center,data,groundAt,source:data.source||'live',setExtinction(enabled){aftermath.visible=enabled;},hidden:changes.length,dispose(){
 if(disposed)return;disposed=true;
 for(const [mesh,i,original] of changes){mesh.setMatrixAt(i,original);mesh.instanceMatrix.needsUpdate=true;}
 scene.remove(group);group.traverse(o=>{o.geometry?.dispose();if(o.material){o.material.map?.dispose();o.material.dispose();}});
 }};
 }finally{for(const geo of geos)geo.dispose();}
}
