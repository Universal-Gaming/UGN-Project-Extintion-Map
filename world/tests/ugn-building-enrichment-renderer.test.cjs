const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync,existsSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {loadModule}=require('./helpers/module.cjs');
const source=readFileSync(join(__dirname,'../js/survey-pilot.js'),'utf8');
let pending;
async function dependencies(){
 if(!pending)pending=(async()=>{
  const roots=[process.env.BUILD71_THREE_ROOT,resolve(__dirname,'../../.preview-dependencies/three'),resolve(__dirname,'../../../three-pinned')].filter(Boolean);
  const root=roots.find(root=>existsSync(join(root,'build/three.webgpu.js')));
  assert.ok(root,'the pinned preview Three checkout is required');
  const engineURL=pathToFileURL(join(root,'build/three.webgpu.js')).href;
  const utilitySource=readFileSync(join(root,'examples/jsm/utils/BufferGeometryUtils.js'),'utf8');
  // CI checks out the pinned engine files without a package installation. Bind
  // the utility's sole bare import exactly as the browser import map does;
  // execute its actual implementation unchanged in every other respect.
  assert.equal((utilitySource.match(/from 'three';/g)||[]).length,1,'one pinned utility engine import');
  const utilityModule=utilitySource.replace("from 'three';",'from '+JSON.stringify(engineURL)+';');
  const [THREE,utils,geo,ground,types]=await Promise.all([
   import(engineURL),
   import('data:text/javascript;base64,'+Buffer.from(utilityModule).toString('base64')),
   import('../js/nyc-survey.mjs'),import('../js/survey-ground.mjs'),import('../js/nyc-street-types.mjs')
  ]);return {THREE,utils,geo,ground,types};
 })();return pending;
}
async function fixture({coverage='roads-only',withRoad=true,initial,land=true}={}){
 const d=await dependencies(),{THREE,geo}=d,tile=geo.tileAt(-73.83,40.76),center=geo.toWorld(...tile.center);
 const polygon={outer:[[-15,-12],[15,-12],[15,12],[-15,12]].map(([x,z])=>({x:center.x+x,z:center.z+z})),holes:[]};
 const building={id:7001,sourceId:101,bin:100001,featureCode:2100,height:16.4,groundElevation:5,polygons:[polygon]};
 const enrichment=(records=[building],other={})=>({version:1,tileId:tile.id,bounds:tile.bounds,center:tile.center,
  buildings:records,missingHeightFootprints:[],missingHeightRecords:[],placeholderFootprints:[],missingHeights:0,
  sourceCounts:{buildings:records.length,streets:0},buildingSource:{kind:'live',complete:true,url:'https://example.invalid/official-buildings'},...other});
 const raw={source:'offline',dataSource:{kind:'offline',tileId:tile.id},coverage,bounds:tile.bounds,center:tile.center,
  buildings:[],missingHeightFootprints:[],missingHeightRecords:[],sourceCounts:{buildings:0,streets:withRoad?1:0},
  streets:withRoad?[{id:41,sourceId:41,name:'FIXTURE ROAD',width:9,roadType:1,levels:[13,13],points:[{x:center.x-90,z:center.z+40},{x:center.x+90,z:center.z+40}]}]:[],...initial};
 let mergeFailure=false,signals=0;
 const api=loadModule(source.replace('export async function buildSurveyPilot','async function buildSurveyPilot')+'\nexport {buildSurveyPilot};',{
  imports:{'three/webgpu':THREE,'three/addons/utils/BufferGeometryUtils.js':{mergeGeometries(...args){if(mergeFailure)throw Error('Simulated mesh allocation failure');return d.utils.mergeGeometries(...args);}},
   './nyc-survey.mjs':{...geo,loadTile:async()=>raw,loadPilot:async()=>raw},'./survey-ground.mjs':d.ground,
   './nyc-street-types.mjs':d.types,'./nyc-signals.mjs':{loadSignalLocations:async()=>{signals++;return [];},signalsInTile:()=>[]}},
  globals:{console,document:{createElement(){throw Error('Enrichment must not allocate sign textures');}}},filename:'survey-pilot.js'});
 const scene=new THREE.Scene(),group=new THREE.Group();
 const generic=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial(),1);generic.name='BoroughBuildings:fixture';
 generic.setMatrixAt(0,new THREE.Matrix4().makeTranslation(center.x,10,center.z));group.add(generic);
 const original=new THREE.Matrix4();generic.getMatrixAt(0,original);
 const boroughs={group,landAt:()=>land?{borough:'queens',filler:false}:null,surveyTerrain:{sample:(x,z)=>20+(x-center.x)*.2+(z-center.z)*.05}};
 const pilot=()=>api.buildSurveyPilot(scene,boroughs,tile);
 const destroy=()=>{generic.geometry.dispose();generic.material.dispose();};
 return {...d,...api,tile,center,polygon,building,enrichment,raw,pilot,scene,group,generic,original,destroy,
  failMerge:()=>{mergeFailure=true;},signals:()=>signals};
}
function geometryInventory(group){const result=[];group.traverse(object=>{if(object.geometry)result.push(object.geometry);});return result;}

test('background measured buildings attach transactionally without changing paved terrain or creating signal requests',async()=>{
 const f=await fixture(),value=await f.pilot(),group=f.scene.getObjectByName('UGNSurveyPilot');
 try{
  const originalRoads=group.children.filter(object=>object.isMesh).map(object=>({object,geometry:object.geometry,positions:object.geometry.getAttribute('position')}));
  const added=value.enrichBuildings(f.enrichment());
  assert.equal(added.length,1);assert.equal(value.colliders.length,1);assert.equal(value.data.coverage,'roads-with-buildings');
  assert.equal(value.data.buildingCoverage,'surveyed');assert.equal(value.data.buildings[0].height,16.4);
  assert.equal(value.data.buildings[0].groundElevation,5,'source ground elevation is retained separately');
  assert.equal(group.userData.survey.buildingQueryComplete,true);assert.equal(group.userData.survey.renderedMeasuredBuildings,1);
  const mesh=group.getObjectByName('MeasuredBuildingVolumes');assert.ok(mesh);
  for(const road of originalRoads){assert.equal(road.object.geometry,road.geometry);assert.equal(road.geometry.getAttribute('position'),road.positions);}
  const points=mesh.geometry.getAttribute('position'),ys=[];for(let i=0;i<points.count;i++)ys.push(points.getY(i));
  assert.ok(Math.abs(Math.max(...ys)-added[0].maxY)<.00001);
  assert.ok(Math.abs(Math.max(...ys)-Math.min(...ys)-16.55)<.00001,'source height plus buried foundation depth');
  for(const point of f.polygon.outer)assert.ok(added[0].minY<value.groundAt(point.x,point.z),'foundation stays beneath the sloping ground');
  assert.equal(f.signals(),0);
  assert.equal(value.enrichBuildings(f.enrichment()).length,0,'a repeated completed result cannot duplicate architecture or collision');
  assert.equal(value.colliders.length,1);
 }finally{value.dispose();f.destroy();}
});

test('failed building geometry, wrong owner, and placeholder heights preserve the already attached roads and metadata',async()=>{
 const f=await fixture(),value=await f.pilot(),group=f.scene.getObjectByName('UGNSurveyPilot');
 try{
  const geometries=geometryInventory(group),data=JSON.stringify(value.data),metadata=JSON.stringify(group.userData.survey);
  const wrongOwner=structuredClone(f.enrichment());wrongOwner.buildings[0].polygons[0].outer.forEach(p=>{p.x+=4000;});
  for(const input of [f.enrichment([{...f.building,height:0}]),f.enrichment([{...f.building,featureCode:1003}]),wrongOwner]){
   assert.throws(()=>value.enrichBuildings(input));assert.equal(value.colliders.length,0);
   assert.equal(JSON.stringify(value.data),data);assert.equal(JSON.stringify(group.userData.survey),metadata);
   assert.deepEqual(geometryInventory(group),geometries);
  }
  f.failMerge();assert.throws(()=>value.enrichBuildings(f.enrichment()),/Simulated mesh/);
  assert.deepEqual(geometryInventory(group),geometries);assert.equal(JSON.stringify(value.data),data);
 }finally{value.dispose();f.destroy();}
});

test('surveyed cells with no street records can render measured buildings and retain unknown-height courtyard boundaries',async()=>{
 const setup=await fixture(),shape={outer:setup.polygon.outer.map(p=>({...p,x:p.x+50})),holes:[setup.polygon.outer.map(p=>({x:setup.center.x+50+(p.x-setup.center.x)/2,z:setup.center.z+(p.z-setup.center.z)/2}))]};
 const raw={buildings:[setup.building],missingHeightFootprints:[{id:2,sourceId:102,height:null,reason:'missing-height',polygons:[shape]}],
  placeholderFootprints:[{id:3,sourceId:103,featureCode:1003,height:10,polygons:[setup.polygon]}],
  missingHeights:1,placeholderCount:1,sourceCounts:{buildings:3,streets:0},buildingSource:{kind:'offline',complete:true}};
 setup.destroy();
 const f=await fixture({coverage:'roads-with-buildings',withRoad:false,initial:raw}),value=await f.pilot(),group=f.scene.getObjectByName('UGNSurveyPilot');
 try{
  assert.equal(value.colliders.length,1,'no volume or collision is invented for zero heights or placeholder triangles');
  assert.equal(group.userData.survey.missingHeightOutlineRings,2);assert.equal(group.userData.survey.measuredBuildingPolygons,1);
  assert.equal(group.userData.survey.roadTriangles,0);assert.equal(group.userData.survey.groundSurface,'retained-cover-triangles');
  assert.equal(f.signals(),0);assert.ok(group.getObjectByName('MeasuredBuildingVolumes'));
  assert.equal(value.enrichBuildings(f.enrichment()).length,0,'packaged building surveys already have their measured layer');
 }finally{value.dispose();f.destroy();}
});

test('a confirmed empty building result is final for the cell and retirement restores scenery and disposes new resources once',async()=>{
 const f=await fixture(),value=await f.pilot(),group=f.scene.getObjectByName('UGNSurveyPilot');
 try{
  assert.equal(value.enrichBuildings(f.enrichment([])).length,0);assert.equal(value.data.buildingSource.complete,true);
  assert.equal(value.data.coverage,'roads-with-buildings');assert.equal(value.enrichBuildings(f.enrichment()).length,0);
  const resources=new Map();group.traverse(object=>{for(const resource of [object.geometry,object.material])if(resource){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
  value.dispose();value.dispose();assert.ok([...resources.values()].every(count=>count===1));
  assert.throws(()=>value.enrichBuildings(f.enrichment()),error=>error.code==='RETIRED_TILE');
  const restored=new f.THREE.Matrix4();f.generic.getMatrixAt(0,restored);assert.deepEqual(restored.elements,f.original.elements);
 }finally{value.dispose();f.destroy();}
});

test('enriched volume and window buffers are released once, with detailing bounded across a dense cell',async()=>{
 const f=await fixture(),value=await f.pilot(),group=f.scene.getObjectByName('UGNSurveyPilot');
 try{
  const buildings=Array.from({length:80},(_,i)=>({...f.building,id:i+1,sourceId:i+1,height:120}));
  value.enrichBuildings(f.enrichment(buildings));
  assert.equal(value.colliders.length,80);assert.ok(group.userData.survey.windowQuads>1000);
  assert.ok(group.userData.survey.windowQuads<=8192,'one tile cannot generate unbounded inferred facade detail');
  const windows=group.getObjectByName('InferredBuildingWindows');assert.ok(windows.geometry.getAttribute('position').count<=8192*6);
  const resources=new Map();group.traverse(object=>{for(const resource of [object.geometry,object.material])if(resource){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
  value.dispose();assert.ok([...resources.values()].every(count=>count===1));
 }finally{value.dispose();f.destroy();}
});

test('a building-only tile with no supported land leaves generic scenery intact',async()=>{
 const setup=await fixture(),initial={buildings:[setup.building],sourceCounts:{buildings:1,streets:0}};setup.destroy();
 const f=await fixture({coverage:'roads-with-buildings',withRoad:false,land:false,initial});
 try{await assert.rejects(f.pilot(),error=>error.code==='NO_LAND_ROADS');assert.equal(f.scene.getObjectByName('UGNSurveyPilot'),undefined);
  const matrix=new f.THREE.Matrix4();f.generic.getMatrixAt(0,matrix);assert.deepEqual(matrix.elements,f.original.elements);
 }finally{f.destroy();}
});
