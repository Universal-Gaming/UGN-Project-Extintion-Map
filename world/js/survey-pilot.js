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
 const streamedSurface=roadsOnly||data.coverage==='roads-with-buildings';
 // Canonical centerlines remain in data.streets for audit. Source segments in
 // surfaceStreets retain the width halo needed to pave across tile borders;
 // clipping against this tile's cover triangles owns the actual surface.
 const renderedStreets=streamedSurface&&Array.isArray(data.surfaceStreets)?data.surfaceStreets:data.streets;
 const group=new THREE.Group();group.name='UGNSurveyPilot';
 const isLand=(x,z)=>{const l=boroughs.landAt(x,z);return !!l&&!l.filler&&['brooklyn','queens','bronx','si','upper'].includes(l.borough);};
 const sampledGroundAt=(x,z)=>{const y=isLand(x,z)?boroughs.surveyTerrain?.sample(x,z):null;return Number.isFinite(y)?Math.max(0,y):null;};
 // A real street must not be drawn on top of an unrelated procedural street grid.
 // Keep the baseline elevation where the DEM has no sample and leave water open.
 const patch=surveyGroundPatch({bounds:data.bounds},sampledGroundAt,isLand);
 const roadSurface=streamedSurface?createSurveySurface(patch):null;
 const groundAt=streamedSurface?(x,z)=>roadSurface.heightAt(x,z):sampledGroundAt;
 const buildingGroundAt=(x,z)=>groundAt(x,z)??sampledGroundAt(x,z);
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
  coverage:streamedSurface?data.coverage:'buildings-and-streets',buildingCoverageComplete:false,
  buildingCoverage:data.coverage==='roads-with-buildings'?'surveyed':roadsOnly?'pending':'surveyed',
  buildingQueryComplete:data.coverage==='roads-with-buildings',buildingSource:data.buildingSource||null,
  groundSurface:streamedSurface?'retained-cover-triangles':'resampled-dem',
  roadSurface:streamedSurface?'cover-triangle-offsets':'resampled-dem-offsets',
  measuredBuildings:data.buildings.length,missingHeights:data.missingHeights||0,
  retainedMissingHeightFootprints:missingHeightFootprints.length,missingHeightOutlineRings:0,
  groundTriangles:patch.indices.length/3};
 const geos=[],colliders=[],roadPositions=[],sidewalkPositions=[],labels=new Set();
 const facadePositions=[],facadeColors=[];
 const lampPoles=[],lampHeads=[],bins=[],markings=[],signalPoles=[],signalHeads=[],debris=[];
 const aftermath=new THREE.Group();aftermath.name='ExtinctionDebris';aftermath.visible=false;group.add(aftermath);
 const wallColor=new THREE.Color();
 let buildingLayer=null;
 try{
 if(streamedSurface){
  buildingLayer=buildSurveyBuildingLayer({data,groundAt:buildingGroundAt,isLand,groundPatch:patch});
  group.add(buildingLayer.group);colliders.push(...buildingLayer.colliders);
  Object.assign(group.userData.survey,buildingLayer.stats);
 }else{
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
 }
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
 if(!streamedSurface&&road.name&&road.width>=4&&len>=12){for(let d=10;d<len-4;d+=32){const x=a.x+dx*d/len-dz/len*(half+1.2),z=a.z+dz*d/len+dx/len*(half+1.2);if(!isLand(x,z))continue;lampPoles.push([x,baseAt(x,z)+3,z]);lampHeads.push([x,baseAt(x,z)+6.05,z]);if(lampPoles.length%4===0){const bx=x+dx/len*1.5,bz=z+dz/len*1.5;if(isLand(bx,bz))bins.push([bx,baseAt(bx,bz)+.45,bz]);if(lampPoles.length%8===0&&isLand(bx+.45,bz))debris.push([bx+.45,baseAt(bx+.45,bz)+.12,bz]);}}}

 }
 if(!streamedSurface&&road.name&&!labels.has(road.name)&&labels.size<80){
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
 if(streamedSurface&&!roadPositions.length&&!buildingLayer?.stats.supportedBuildingFeatures){
 // Do not erase scenery for a road tile whose supported centerlines produce
 // no land pavement (for example, an edge tile lying entirely in water).
 const error=Error('Road survey has no supported land surface');error.code='NO_LAND_ROADS';throw error;
 }
 function surface(positions,color){if(!positions.length)return;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();group.add(new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,roughness:1})));}
 surface(roadPositions,0x383b3b);surface(sidewalkPositions,0x99958c);surface(markings,0xbeb9a4);
 group.userData.survey.roadTriangles=roadPositions.length/9;
 function props(positions,geo,mat,parent=group){if(!positions.length){geo.dispose();mat.dispose();return;}const mesh=new THREE.InstancedMesh(geo,mat,positions.length),m=new THREE.Matrix4();positions.forEach(([x,y,z],i)=>{m.makeTranslation(x,y,z);mesh.setMatrixAt(i,m);});mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();parent.add(mesh);}
 props(lampPoles,new THREE.CylinderGeometry(.065,.1,6,7),new THREE.MeshStandardMaterial({color:0x51575a,roughness:.72}));
 props(lampHeads,new THREE.BoxGeometry(.48,.16,.25),new THREE.MeshStandardMaterial({color:0xbcb8a1,roughness:.5}));
 props(bins,new THREE.CylinderGeometry(.28,.25,.9,8),new THREE.MeshStandardMaterial({color:0x33433a,roughness:.85}));
 // Streamed street packages, including enriched buildings, attach without an
 // unrelated signal request or generated furniture/textures. Original detailed cells retain it.
 if(!streamedSurface)try{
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
 let disposed=false,buildingEnriched=data.coverage==='roads-with-buildings';
 const value={colliders,center,data,groundAt,source:data.source||'live',setExtinction(enabled){aftermath.visible=enabled;},hidden:changes.length,
 enrichBuildings(enrichment){
  if(disposed){const error=Error('Survey tile is already retired');error.code='RETIRED_TILE';throw error;}
  if(!streamedSurface||buildingEnriched)return [];
  if(!tile||enrichment?.tileId!==tile.id||!sameNumbers(enrichment.bounds,tile.bounds)||
    !sameNumbers(enrichment.center,tile.center)||enrichment.buildingSource?.complete!==true||
    !Array.isArray(enrichment.buildings)||!Number.isInteger(enrichment.sourceCounts?.buildings)||
    enrichment.sourceCounts.buildings<enrichment.buildings.length)throw Error('Invalid complete building enrichment');
  const owned=ownedTileData({...enrichment,streets:[]},tile);
  for(const key of ['buildings','missingHeightFootprints','placeholderFootprints']){
   if(polygonCount(owned[key])!==polygonCount(enrichment[key]))throw Error('Building enrichment crosses tile ownership');
  }
  // Every potentially failing geometry operation happens off-scene. Roads and
  // their collision/terrain state stay intact if the source cannot be rendered.
  const staged=buildSurveyBuildingLayer({data:owned,groundAt:buildingGroundAt,isLand,groundPatch:patch});
  const next={...data,buildings:owned.buildings,missingHeightFootprints:owned.missingHeightFootprints||[],
   missingHeightRecords:owned.missingHeightRecords||[],placeholderFootprints:owned.placeholderFootprints||[],
   missingHeights:owned.missingHeights||0,placeholderCount:owned.placeholderCount||0,
   buildingSource:owned.buildingSource,buildingCoverage:'surveyed',coverage:'roads-with-buildings',
   sourceCounts:{...data.sourceCounts,buildings:owned.sourceCounts.buildings}};
  group.add(staged.group);
  colliders.push(...staged.colliders);Object.assign(data,next);buildingEnriched=true;
  Object.assign(group.userData.survey,staged.stats,{coverage:'roads-with-buildings',buildingCoverage:'surveyed',
   buildingSource:owned.buildingSource,buildingQueryComplete:true,buildings:data.buildings.length,
   measuredBuildings:data.buildings.length,missingHeights:data.missingHeights,
   retainedMissingHeightFootprints:data.missingHeightFootprints.length});
  group.updateMatrixWorld(true);
  return staged.colliders;
 },dispose(){
 if(disposed)return;disposed=true;
 for(const [mesh,i,original] of changes){mesh.setMatrixAt(i,original);mesh.instanceMatrix.needsUpdate=true;}
 scene.remove(group);disposeSurveyObject(group);
 }};
 return value;
 }catch(error){disposeSurveyObject(group);throw error;}finally{for(const geo of geos)geo.dispose();}
}

const sameNumbers=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>Number.isFinite(v)&&Math.abs(v-b[i])<1e-9);
const polygonCount=records=>(records||[]).reduce((sum,record)=>sum+(record.polygons?.length||0),0);
function disposeSurveyObject(group){
 const geometries=new Set(),materials=new Set(),textures=new Set();
 group.traverse(object=>{
  if(object.geometry)geometries.add(object.geometry);
  for(const material of object.material?(Array.isArray(object.material)?object.material:[object.material]):[]){
   materials.add(material);if(material.map)textures.add(material.map);
  }
 });
 for(const texture of textures)texture.dispose();
 for(const material of materials)material.dispose();
 for(const geometry of geometries)geometry.dispose();
}

// Only the new measured-building layer uses this bounded detailing path. Original
// detailed cells retain their established geometry. Footprint and roof height are
// source measurements; facade colors, windows and the buried foundation are visual
// interpretations, explicitly recorded below rather than claimed as surveyed assets.
export function buildSurveyBuildingLayer({data,groundAt,isLand,groundPatch}){
 const group=new THREE.Group();group.name='SurveyMeasuredBuildings';
 const geos=[],colliders=[],facades=[],colors=[];
 const stats={measuredBuildingPolygons:0,renderedMeasuredBuildings:0,missingHeightOutlineRings:0,
  supportedBuildingFeatures:0,skippedOffLandPolygons:0,windowQuads:0,
  architectureDetail:'Inferred muted materials and bounded window pattern; measured footprints and roof heights',
  buildingGroundPlacement:'Level roof from lowest local DEM support; buried foundation skirt; source ground elevation retained separately'};
 const buildings=data.buildings||[],missing=data.missingHeightFootprints||[];
 if(!Array.isArray(buildings)||!Array.isArray(missing)||buildings.length>10000||missing.length>10000)throw Error('Invalid measured building collection');
 const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z);
 let sourceVertices=0,geometryVertices=0,groundSamples=0;
 function checkedPolygon(polygon){
  if(!polygon||!Array.isArray(polygon.outer)||polygon.outer.length<3||!Array.isArray(polygon.holes))throw Error('Invalid measured building footprint');
  for(const ring of [polygon.outer,...polygon.holes]){
   if(!Array.isArray(ring)||ring.length<3||!ring.every(finite))throw Error('Invalid measured building ring');
   sourceVertices+=ring.length;if(sourceVertices>120000)throw Error('Measured building geometry exceeds tile budget');
  }
 }
 const maxWindowQuads=8192,windowBudget=Math.max(2,Math.floor(maxWindowQuads/Math.max(1,polygonCount(buildings))));
 const palette=[0x82786a,0x897c6c,0x927466,0x736c64,0x8a8170,0x887d70,0x736f6b,0x9b9182];
 const wallColor=new THREE.Color(),windowColor=new THREE.Color();
 const supportTriangles=[];
 if(groundPatch)for(let i=0;i<groundPatch.indices.length;i+=3){
  const points=groundPatch.indices.slice(i,i+3).map(index=>groundPatch.points[index]);
  if(points.length===3&&points.every(point=>point&&Number.isFinite(point.y)))supportTriangles.push({
   minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),
   minZ:Math.min(...points.map(p=>p.z)),maxZ:Math.max(...points.map(p=>p.z)),
   points:points.map(p=>({x:Math.fround(p.x),y:Math.fround(p.y+.04),z:Math.fround(p.z)}))});
 }
 function support(polygon){
  const points=polygon.outer,xs=points.map(p=>p.x),zs=points.map(p=>p.z);
  const bounds={minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs)};
  let minimum=Infinity;const include=y=>{if(Number.isFinite(y))minimum=Math.min(minimum,y);};
  for(const ring of [polygon.outer,...polygon.holes])for(let i=0;i<ring.length;i++){
   const a=ring[i],b=ring[(i+1)%ring.length],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/8));
   groundSamples+=steps;if(groundSamples>120000)throw Error('Measured building ground support exceeds tile budget');
   for(let j=0;j<steps;j++){
    const x=a.x+(b.x-a.x)*j/steps,z=a.z+(b.z-a.z)*j/steps;
    include(groundAt(x,z));
   }
  }
  // Clip retained terrain triangles to the footprint box before finding its
  // lowest support. This bounds the planar surface from below without lowering
  // the entire building to an unrelated downhill vertex outside that box.
  for(const triangle of supportTriangles){
   if(triangle.maxX<bounds.minX||triangle.minX>bounds.maxX||triangle.maxZ<bounds.minZ||triangle.minZ>bounds.maxZ)continue;
   let clipped=triangle.points;
   for(const [axis,edge,sign] of [['x',bounds.minX,1],['x',bounds.maxX,-1],['z',bounds.minZ,1],['z',bounds.maxZ,-1]]){
    if(!clipped.length)break;const output=[];let previous=clipped.at(-1),dp=(previous[axis]-edge)*sign;
    for(const current of clipped){
     const dc=(current[axis]-edge)*sign;
     if((dp>=0)!==(dc>=0)){const t=dp/(dp-dc);output.push({x:previous.x+(current.x-previous.x)*t,y:previous.y+(current.y-previous.y)*t,z:previous.z+(current.z-previous.z)*t});}
     if(dc>=0)output.push(current);previous=current;dp=dc;
    }
    clipped=output;
   }
   for(const point of clipped)include(point.y);
  }
  return {...bounds,base:Number.isFinite(minimum)?minimum:0};
 }
 try{
  for(const building of buildings){
   if(!Number.isFinite(building.height)||building.height<=0||!Array.isArray(building.polygons)||!building.polygons.length||Number(building.featureCode)===1003||Number(building.featCode)===1003)throw Error('Unmeasured or placeholder building volume');
   let rendered=false;
   for(const polygon of building.polygons){
    checkedPolygon(polygon);
    if(!polygon.outer.some(p=>isLand(p.x,p.z))){stats.skippedOffLandPolygons++;continue;}
    const {outer,holes}=polygon,{base,...bounds}=support(polygon),bottom=base-.15;
    const shape=new THREE.Shape(outer.map(p=>new THREE.Vector2(p.x,-p.z)));
    for(const hole of holes)shape.holes.push(new THREE.Path(hole.map(p=>new THREE.Vector2(p.x,-p.z))));
    const geometry=new THREE.ExtrudeGeometry(shape,{depth:building.height+.15,bevelEnabled:false,curveSegments:1});
    geometry.rotateX(-Math.PI/2);geometry.translate(0,bottom,0);geos.push(geometry);
    const positions=geometry.getAttribute('position'),normals=geometry.getAttribute('normal');
    geometryVertices+=positions.count;if(geometryVertices>1500000)throw Error('Measured building mesh exceeds tile budget');
    let hash=0;for(const char of String(building.id??building.sourceId??''))hash=(hash*31+char.charCodeAt(0))>>>0;
    const vertexColors=new Float32Array(positions.count*3);
    for(let i=0;i<positions.count;i++){
     wallColor.set(normals.getY(i)>.8?0x555653:palette[hash%palette.length]);
     vertexColors.set([wallColor.r,wallColor.g,wallColor.b],i*3);
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(vertexColors,3));
    const floorCount=Math.min(60,Math.max(0,Math.floor((building.height-1)/3.25)));
    const baysFor=ring=>ring.map((a,i)=>{const b=ring[(i+1)%ring.length],len=Math.hypot(b.x-a.x,b.z-a.z);return len>=3?Math.min(40,Math.floor(len/2.7)):0;});
    const rings=[outer,...holes],bayCounts=rings.map(baysFor);
    const potential=bayCounts.reduce((sum,bays)=>sum+bays.reduce((a,b)=>a+b,0),0)*floorCount*2;
    const stride=Math.max(1,Math.ceil(potential/windowBudget));let candidate=0,localQuads=0;
    for(let r=0;r<rings.length;r++)for(let i=0;i<rings[r].length;i++){
     const a=rings[r][i],b=rings[r][(i+1)%rings[r].length],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),bays=bayCounts[r][i];
     const slots=floorCount*bays,first=stride-(candidate%stride)-1;
     for(let slot=first;slot<slots;slot+=stride){
      if(stats.windowQuads+2>maxWindowQuads||localQuads+2>windowBudget)break;
      const f=Math.floor(slot/bays),j=slot%bays;
      const k=(j+.5)/bays,wx=a.x+dx*k,wz=a.z+dz*k,y=base+1.6+f*3.25;
      if(y+.72>base+building.height)continue;
      const ux=dx/len*.65,uz=dz/len*.65;
      for(const sign of [-1,1]){
       const x=wx-dz/len*.025*sign,z=wz+dx/len*.025*sign;
       facades.push(x-ux,y-.72,z-uz,x+ux,y-.72,z+uz,x+ux,y+.72,z+uz,x-ux,y-.72,z-uz,x+ux,y+.72,z+uz,x-ux,y+.72,z-uz);
       windowColor.set(((f*13+j*7+i*3+hash)%11===0)?0x655f54:0x26343b);
       for(let n=0;n<6;n++)colors.push(windowColor.r,windowColor.g,windowColor.b);
      }
      stats.windowQuads+=2;localQuads+=2;
     }
     candidate+=slots;
    }
    colliders.push({...bounds,minY:bottom,maxY:base+building.height,polygon,sourceId:building.sourceId??building.id});
    stats.measuredBuildingPolygons++;stats.supportedBuildingFeatures++;rendered=true;
   }
   if(rendered)stats.renderedMeasuredBuildings++;
  }
  if(geos.length){
   const merged=mergeGeometries(geos,false);if(!merged)throw Error('Cannot merge measured building layer');
   const mesh=new THREE.Mesh(merged,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.92}));
   mesh.name='MeasuredBuildingVolumes';group.add(mesh);
  }
  if(facades.length){
   const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(facades,3));
   geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
   const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}));
   mesh.name='InferredBuildingWindows';group.add(mesh);
  }
  for(const footprint of missing){
   if(!Array.isArray(footprint.polygons))throw Error('Missing unmeasured footprint geometry');
   for(const polygon of footprint.polygons){
    checkedPolygon(polygon);if(!polygon.outer.some(p=>isLand(p.x,p.z)))continue;
    stats.supportedBuildingFeatures++;
    for(const [ringIndex,ring] of [polygon.outer,...polygon.holes].entries()){
     const points=[];
     for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length],steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/8));
      for(let j=0;j<steps;j++){
       const x=a.x+(b.x-a.x)*j/steps,z=a.z+(b.z-a.z)*j/steps;
       points.push(new THREE.Vector3(x,(groundAt(x,z)??0)+.035,z));
      }
     }
     const line=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineBasicMaterial({color:0xb4a584,depthTest:true,depthWrite:false}));
     line.name='SurveyFootprintWithoutHeight';line.userData.survey={sourceId:footprint.sourceId??footprint.id,height:null,reason:footprint.reason||'missing-height',boundary:ringIndex===0?'exterior':'hole'};
     group.add(line);stats.missingHeightOutlineRings++;
    }
   }
  }
  group.userData.survey=stats;
  return {group,colliders,stats};
 }catch(error){disposeSurveyObject(group);throw error;}finally{for(const geometry of geos)geometry.dispose();}
}
