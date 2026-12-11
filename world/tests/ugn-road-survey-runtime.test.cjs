const test = require('node:test');
const assert = require('node:assert/strict');
const {existsSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {loadModule} = require('./helpers/module.cjs');

const pilotSource = readFileSync(join(__dirname, '../js/survey-pilot.js'), 'utf8');
const streamSource = readFileSync(join(__dirname, '../js/survey-stream.js'), 'utf8');
let dependencies;
async function imports() {
  if (!dependencies) dependencies = (async () => {
    const roots = [process.env.BUILD71_THREE_ROOT,
      resolve(__dirname, '../../.preview-dependencies/three'), resolve(__dirname, '../../../three-pinned')].filter(Boolean);
    const engine = roots.map(root => join(root, 'build/three.webgpu.js')).find(existsSync);
    assert.ok(engine, 'the preview workflow\'s exact Build 71 Three checkout is required');
    const [THREE, geo, ground, types] = await Promise.all([
      import(pathToFileURL(engine)), import('../js/nyc-survey.mjs'),
      import('../js/survey-ground.mjs'), import('../js/nyc-street-types.mjs')
    ]);
    return {THREE, geo, ground, types};
  })();
  return dependencies;
}

async function fixture({coverage = 'roads-only', land = () => 'queens', width = 9, recorded, terrainSample} = {}) {
  const {THREE, geo, ground, types} = await imports();
  const tile = recorded?.tile || geo.tileAt(-73.94, 40.75), center = geo.toWorld(...tile.center);
  const raw = {source:'offline', dataSource:{kind:'offline', tileId:tile.id}, coverage,
    bounds:tile.bounds, center:tile.center, buildings:[], missingHeights:0,
    missingHeightFootprints:[], missingHeightRecords:[], sourceCounts:{buildings:0, streets:1},
    streets:recorded?[recorded.road]:[{id:41, sourceId:41, name:'SOURCE STREET', width, roadType:1, levels:[13,13],
      points:[{x:center.x - 90, z:center.z}, {x:center.x + 90, z:center.z}]}]};
  if(recorded?.surfaceOnly){raw.surfaceStreets=raw.streets;raw.streets=[];}
  let signals = 0, canvases = 0;
  const context2D = {fillRect(){}, strokeRect(){}, fillText(){}};
  const {buildSurveyPilot} = loadModule(
    pilotSource.replace('export async function buildSurveyPilot', 'async function buildSurveyPilot') +
    '\nexport {buildSurveyPilot};', {
      imports:{
        'three/webgpu':THREE,
        'three/addons/utils/BufferGeometryUtils.js':{mergeGeometries(){throw Error('Road data has no measured buildings');}},
        './nyc-survey.mjs':{...geo, loadTile:async() => raw, loadPilot:async() => raw},
        './survey-ground.mjs':ground,
        './nyc-street-types.mjs':types,
        './nyc-signals.mjs':{loadSignalLocations:async() => {signals++; return [];}, signalsInTile:() => []}
      },
      globals:{console, document:{createElement(name){
        assert.equal(name, 'canvas'); canvases++;
        return {width:0, height:0, getContext:() => context2D};
      }}}, filename:'survey-pilot.js'
    });
  const scene = new THREE.Scene(), group = new THREE.Group();
  const generic = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 3);
  generic.name = 'BoroughBuildings:test';
  const originals = [[center.x, 8, center.z], [center.x + 900, 8, center.z], [center.x + 50, 8, center.z + 50]]
    .map(point => new THREE.Matrix4().makeTranslation(...point));
  originals.forEach((matrix, i) => generic.setMatrixAt(i, matrix));
  // Instance buffers are Float32; compare the exact existing GPU-side values.
  originals.forEach((matrix, i) => generic.getMatrixAt(i, matrix));
  group.add(generic);
  const landmark = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 1);
  landmark.name = 'PreservedLandmark'; landmark.setMatrixAt(0, originals[0]); group.add(landmark);
  const terrain = terrainSample || (recorded ? (await import('../js/nyc-terrain.mjs')).createHeightSampler(recorded.meta,new Float32Array(recorded.values)) :
    (x, z) => 20 + (x - center.x) / 100 + (z - center.z) / 200);
  const boroughs = {group, landAt(x, z){
    const borough = land(x - center.x, z - center.z);
    return borough ? {borough, filler:false} : null;
  }, surveyTerrain:{sample:terrain}};
  const matrixAt = (mesh, i) => {const m = new THREE.Matrix4(); mesh.getMatrixAt(i, m); return m;};
  const build = async() => {
    const pilot = await buildSurveyPilot(scene, boroughs, tile);
    const rendered = scene.getObjectByName('UGNSurveyPilot');
    const surface = color => rendered.children.find(mesh => mesh.isMesh && !mesh.isInstancedMesh && mesh.material.color?.getHex() === color);
    return {pilot, rendered, road:surface(0x383b3b), sidewalk:surface(0x99958c), markings:surface(0xbeb9a4)};
  };
  const destroyFixture = () => {for (const mesh of [generic, landmark]) {mesh.geometry.dispose(); mesh.material.dispose();}};
  return {THREE, geo, raw, center, terrain, scene, generic, landmark, originals, matrixAt,
    build, destroyFixture, counts:() => ({signals, canvases})};
}

test('production road-only cells attach measured pavement without signal requests, sign textures, or invented building collision', async() => {
  const f = await fixture(), built = await f.build();
  try {
    assert.ok(built.road && built.sidewalk && built.markings);
    assert.equal(built.pilot.colliders.length, 0);
    assert.equal(built.rendered.userData.survey.coverage, 'roads-only');
    assert.equal(built.rendered.userData.survey.buildingCoverageComplete, false);
    assert.equal(built.rendered.userData.survey.measuredBuildings, 0);
    assert.ok(built.rendered.userData.survey.roadTriangles > 0);
    assert.deepEqual(f.counts(), {signals:0, canvases:0});
    assert.equal(built.rendered.children.filter(object => object.isSprite || object.isInstancedMesh).length, 0);
    const positions = built.road.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      assert.ok(Math.abs(positions.getY(i) - f.terrain(positions.getX(i), positions.getZ(i)) - .16) < .00001);
    }
  } finally {built.pilot.dispose(); f.destroyFixture();}
});

test('road-only retirement restores only hidden outer-borough instances and disposes generated resources once', async() => {
  const f = await fixture({land:(x,z) => Math.abs(x-50) < 1 && Math.abs(z-50) < 1 ? 'manhattan' : 'queens'});
  const built = await f.build();
  try {
    assert.equal(built.pilot.hidden, 1);
    assert.ok(f.matrixAt(f.generic,0).elements[13] < -9000);
    for (const i of [1,2]) assert.deepEqual(f.matrixAt(f.generic,i).elements, f.originals[i].elements);
    assert.deepEqual(f.matrixAt(f.landmark,0).elements, f.originals[0].elements);
    const disposals = new Map();
    built.rendered.traverse(object => {
      for (const resource of [object.geometry, object.material]) if (resource) {
        disposals.set(resource,0); resource.addEventListener('dispose', () => disposals.set(resource,disposals.get(resource)+1));
      }
    });
    built.pilot.dispose(); built.pilot.dispose();
    assert.equal(f.scene.getObjectByName('UGNSurveyPilot'),undefined);
    for (let i=0;i<3;i++) assert.deepEqual(f.matrixAt(f.generic,i).elements,f.originals[i].elements);
    assert.ok(disposals.size > 0);
    assert.ok([...disposals.values()].every(count => count === 1));
  } finally {built.pilot.dispose(); f.destroyFixture();}
});

test('production pavement follows land across an inlet and clips a wide shoreline without bridging sampled water', async() => {
  for (const kind of ['inlet','shoreline']) {
    const land = (x,z) => (kind === 'inlet' ? Math.abs(x) >= 3 : z <= 2) ? 'queens' : null;
    const f = await fixture({land,width:24}), built = await f.build();
    try {
      assert.ok(built.road);
      for (const mesh of [built.road,built.sidewalk,built.markings].filter(Boolean)) {
        const p = mesh.geometry.getAttribute('position');
        for (let i=0;i<p.count;i+=3) {
          const vertices = [0,1,2].map(n => ({x:p.getX(i+n)-f.center.x,z:p.getZ(i+n)-f.center.z}));
          for (const v of vertices) assert.ok(land(v.x,v.z), kind+' vertex must remain on eligible land');
          const midpoint = {x:vertices.reduce((n,v)=>n+v.x,0)/3,z:vertices.reduce((n,v)=>n+v.z,0)/3};
          assert.ok(land(midpoint.x,midpoint.z),kind+' triangle must not span sampled water');
          if (kind === 'inlet') assert.ok(vertices.every(v=>v.x < -2.99) || vertices.every(v=>v.x > 2.99));
          for(let n=0;n<3;n++) assert.ok(Math.hypot(vertices[n].x-vertices[(n+1)%3].x,vertices[n].z-vertices[(n+1)%3].z) <= 11.32,
            'longitudinal and cross-width sampling bounds the triangle diagonal');
        }
      }
    } finally {built.pilot.dispose(); f.destroyFixture();}
  }
});

test('a road-only tile with no eligible land cannot erase the existing scenery', async() => {
  const f = await fixture({land:() => null});
  try {
    await assert.rejects(f.build(),error => error.code === 'NO_LAND_ROADS');
    assert.equal(f.scene.getObjectByName('UGNSurveyPilot'),undefined);
    for(let i=0;i<3;i++) assert.deepEqual(f.matrixAt(f.generic,i).elements,f.originals[i].elements);
    assert.deepEqual(f.counts(),{signals:0,canvases:0});
  } finally {f.destroyFixture();}
});

test('detailed cells retain their existing optional street signs and signal query', async() => {
  const f = await fixture({coverage:'buildings-and-streets'}), built = await f.build();
  try {
    assert.equal(built.rendered.userData.survey.coverage,'buildings-and-streets');
    assert.deepEqual(f.counts(),{signals:1,canvases:1});
    assert.ok(built.rendered.children.some(object=>object.isSprite));
  } finally {built.pilot.dispose(); f.destroyFixture();}
});

test('recorded E 175 ST road, sidewalk and markings conform to the rendered hill instead of passing below it', async() => {
  const recorded = JSON.parse(readFileSync(join(__dirname,'fixtures/road-surface-e175.json'),'utf8'));
  const f = await fixture({recorded,land:()=> 'bronx'}), built = await f.build();
  try {
    const p = f.geo.toWorld(-73.90954766944532,40.84651011583574);
    assert.ok(built.pilot.groundAt(p.x,p.z) - (f.terrain(p.x,p.z)+.16) > 1,
      'recorded source reproduces the independently sampled road buried by more than one metre');
    assert.equal(built.rendered.userData.survey.groundSurface,'retained-cover-triangles');
    for (const [mesh,offset] of [[built.road,.12],[built.sidewalk,.15],[built.markings,.135]]) {
      assert.ok(mesh,'all paved layers must remain visible above the same hill');
      const positions=mesh.geometry.getAttribute('position');
      for(let i=0;i<positions.count;i+=3) {
        const x=[0,1,2].map(n=>positions.getX(i+n)),y=[0,1,2].map(n=>positions.getY(i+n)),z=[0,1,2].map(n=>positions.getZ(i+n));
        const area=Math.abs((x[1]-x[0])*(z[2]-z[0])-(z[1]-z[0])*(x[2]-x[0]));
        if(area<1e-6)continue; // GPU-degenerate Float32 edge slivers have no surface area.
        for(const weights of [[1/3,1/3,1/3],[.6,.2,.2],[.2,.6,.2],[.2,.2,.6]]) {
          const weighted=values=>values.reduce((sum,value,n)=>sum+value*weights[n],0);
          const groundHeight=built.pilot.groundAt(weighted(x),weighted(z));
          assert.notEqual(groundHeight,null,'pavement must remain on a retained ground triangle');
          assert.ok(Math.abs(weighted(y)-groundHeight-offset)<.005,
            'pavement follows that exact triangle, with only the stated surface offset and Float32 error');
        }
      }
    }
  } finally {built.pilot.dispose(); f.destroyFixture();}
});

test('original source width halos pave oblique and parallel tile borders without missing wedges or duplicate area',async()=>{
  const {geo}=await imports(),west=geo.tileAt(-73.94,40.75),east=geo.tileAt(west.center[0]+.004,west.center[1]);
  const area=mesh=>{
    const p=mesh.geometry.getAttribute('position');let result=0;
    for(let i=0;i<p.count;i+=3)result+=Math.abs((p.getX(i+1)-p.getX(i))*(p.getZ(i+2)-p.getZ(i))-
      (p.getZ(i+1)-p.getZ(i))*(p.getX(i+2)-p.getX(i)))/2;
    return result;
  };
  for(const kind of ['oblique','parallel']){
    const points=kind==='oblique'?[geo.toWorld(...west.center),geo.toWorld(east.center[0],east.center[1]+.0008)]:
      [geo.toWorld(west.bounds[2]-.00002,west.center[1]-.0006),geo.toWorld(west.bounds[2]-.00002,west.center[1]+.0006)];
    const road={id:77,sourceId:77,name:'BOUNDARY FIXTURE',width:12,roadType:1,levels:[13,13],points};
    const length=Math.hypot(points[1].x-points[0].x,points[1].z-points[0].z),fixtures=[],built=[];
    try{
      for(const tile of [west,east]){
        const f=await fixture({recorded:{tile,road,surfaceOnly:true},terrainSample:()=>5});fixtures.push(f);built.push(await f.build());
      }
      for(const value of built){
        assert.equal(value.pilot.data.streets.length,0,'edge-only input retains its separate canonical centerline audit');
        assert.equal(value.pilot.data.surfaceStreets.length,1);
        assert.ok(value.road&&value.sidewalk,'both ownership cells need actual measured-width geometry');
      }
      for(const [surface,width] of [['road',12],['sidewalk',3.6]]){
        const sum=built.reduce((total,value)=>total+area(value[surface]),0),expected=length*width;
        assert.ok(Math.abs(sum-expected)<expected*.00002+.05,
          kind+' '+surface+' area must equal the entire surveyed strip, allowing Float32 millimetres');
      }
    }finally{for(const value of built)value.pilot.dispose();for(const f of fixtures)f.destroyFixture();}
  }
});

test('hash-verified edge-only road cells load and reject invented grades or coverage',async()=>{
  const {geo}=await imports(),tile=geo.tileAt(-73.94,40.75);
  const {createOfflineTileReader,validateTilePayload}=await import('../js/survey-offline.mjs');
  const {gzipSync}=require('node:zlib'),{createHash}=require('node:crypto');
  const road={id:71,sourceId:71,name:'HALO FIXTURE',width:12,roadType:1,levels:[13,13],
    points:[geo.toWorld(tile.bounds[0]-.00002,tile.center[1]-.0006),geo.toWorld(tile.bounds[0]-.00002,tile.center[1]+.0006)]};
  const raw={bounds:tile.bounds,center:tile.center,coverage:'roads-only',buildings:[],streets:[],surfaceStreets:[road],
    sourceCounts:{buildings:0,streets:1,canonicalStreets:0},missingHeightRecords:[],missingHeightFootprints:[]};
  const payload={version:1,id:tile.id,bounds:tile.bounds,raw};
  const decoded=Buffer.from(JSON.stringify(payload)),bytes=gzipSync(decoded),sha256=createHash('sha256').update(bytes).digest('hex');
  const entry={bounds:tile.bounds,bytes:bytes.length,decodedBytes:decoded.length,sha256,file:tile.id+'-'+sha256.slice(0,16)+'.json.gz'};
  let requests=0;
  const reader=createOfflineTileReader({base:new URL('https://example.invalid/survey-tiles/'),fetcher:async input=>{
    requests++;return new Response(new URL(input).pathname.endsWith('/manifest.json')?JSON.stringify({version:1,tiles:{[tile.id]:entry}}):bytes);
  }});
  const result=await reader(tile);
  assert.equal(result.source,'offline');assert.equal(result.streets.length,0);assert.equal(result.surfaceStreets.length,1);assert.equal(requests,2);
  for(const edit of [
    value=>{value.raw.surfaceStreets[0].levels=[17,17];},
    value=>{value.raw.surfaceStreets[0].width=0;},
    value=>{value.raw.surfaceStreets[0].sourceId=null;},
    value=>{value.raw.surfaceStreets[0].roadType=14;},
    value=>{value.raw.sourceCounts.streets=0;},
    value=>{value.raw.coverage='buildings-and-streets';},
    value=>{value.raw.sourceCounts.buildings=1;}
  ]){
    const changed=structuredClone(payload);edit(changed);assert.throws(()=>validateTilePayload(changed,tile),/road-only|Road-only|surface street/);
  }
});

test('road streaming stays bounded, serial, and outside protected Manhattan while reporting pending buildings', async() => {
  const geo = await import('../js/nyc-survey.mjs');
  const names = ['tileAt','toLonLat','toWorld','inside','canonicalOfflineTile'];
  const create = new Function(...names,'buildSurveyPilot',
    streamSource.replace(/^import .*;\r?\n/gm,'').replace('export function createSurveyStream','return function createSurveyStream'));
  const tile = geo.tileAt(-73.94,40.75), position = geo.toWorld(...tile.center), values=[], pending=[], reports=[];
  let outer=true, requests=0;
  const build = (_scene,_boroughs,t) => {
    requests++;
    return new Promise(resolve => pending.push(() => {
      const value={colliders:[],center:geo.toWorld(...t.center),source:'offline',
        data:{bounds:t.bounds,center:t.center,coverage:'roads-only'},groundAt:()=>17,disposed:0,
        dispose(){this.disposed++;},setExtinction(){}};
      values.push(value); resolve(value);
    }));
  };
  const untouched={baseline:true},controller={colliders:[untouched]};
  const stream=create(...names.map(name=>geo[name]),build)({},
    {landAt:()=>({borough:outer?'queens':'manhattan',filler:false})},controller,
    {report:message=>reports.push(message)});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  stream.update(position,0); stream.update(position,1000); stream.update(position,2000);
  assert.equal(requests,1,'a slow tile never starts concurrent requests');
  pending.shift()();await flush();
  for(let i=1;i<9;i++) {stream.update(position,2000+i*1000);assert.equal(pending.length,1);pending.shift()();await flush();}
  stream.update(position,12000);
  assert.equal(requests,9,'exactly the nearby 3x3 cells attach');
  assert.equal(values.filter(value=>!value.disposed).length,9);
  assert.match(reports.at(-1),/Road survey · 9 nearby tiles · building surveys pending/);
  assert.deepEqual(controller.colliders,[untouched]);
  assert.equal(stream.groundAt(position.x,position.z),17);
  outer=false;stream.update(position,13000);await flush();
  assert.equal(requests,9,'entering Manhattan never requests road-only geometry there');
  assert.ok(values.every(value=>value.disposed===1));
  assert.equal(stream.groundAt(position.x,position.z),null);
  assert.deepEqual(controller.colliders,[untouched]);
});
