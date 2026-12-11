const test = require('node:test');
const assert = require('node:assert/strict');
const {existsSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const {loadModule} = require('./helpers/module.cjs');

// Recorded CSCL geometries from the pinned 183-tile package. Levels are the
// source's categorical codes, not metre elevations or offsets from zero.
const recorded = [
  {sourceId:14754,id:169826,name:'HOWARD AVE',width:7.315200000000001,roadType:1,levels:[13,13],
    points:[{x:-1210.5247525867987,z:16607.89140646025},{x:-1202.3988591243733,z:16639.339401167905},
      {x:-1148.3022947453928,z:16719.75678101168},{x:-1089.819015511217,z:16806.695662061007}]},
  {sourceId:30474,id:176233,name:'FERRY TERMINAL VIA',width:7.315200000000001,roadType:1,levels:[17,17],
    points:[{x:-954.5496688564415,z:14487.957353534628},{x:-983.0548452324974,z:14535.329311411384},
      {x:-1000.123047186551,z:14573.618924725435}]},
  {sourceId:24169,id:19129,name:'ADAM POWELL BLVD',width:9.144,roadType:1,levels:[9,9],
    points:[{x:-583.8772393216054,z:-8972.283484383544},{x:-584.1037640455365,z:-9017.776995959135}]}
];
const pilotSource = readFileSync(join(__dirname, '../js/survey-pilot.js'), 'utf8');
let imports;
async function dependencies() {
  if (!imports) imports = (async () => {
    const roots = [process.env.BUILD71_THREE_ROOT,
      resolve(__dirname, '../../.preview-dependencies/three'), resolve(__dirname, '../../../three-pinned')].filter(Boolean);
    const engine = roots.map(root => join(root, 'build/three.webgpu.js')).find(existsSync);
    assert.ok(engine, 'the exact Build 71 Three checkout used by the preview workflow is required');
    const [THREE, geo, ground, types] = await Promise.all([
      import(pathToFileURL(engine)), import('../js/nyc-survey.mjs'),
      import('../js/survey-ground.mjs'), import('../js/nyc-street-types.mjs')
    ]);
    return {THREE, geo, ground, types};
  })();
  return imports;
}

async function build(streets) {
  const {THREE, geo, ground, types} = await dependencies();
  const center = geo.toLonLat(recorded[0].points[0].x, recorded[0].points[0].z);
  const tile = geo.tileAt(...center);
  const raw = {source:'live',center,bounds:tile.bounds,buildings:[],streets};
  const terrain = (x,z) => 12 + x/10000 + z/100000;
  const context2D = {fillRect(){},strokeRect(){},fillText(){}};
  const document = {createElement(name) {
    assert.equal(name, 'canvas');
    return {width:0,height:0,getContext:() => context2D};
  }};
  const {buildSurveyPilot} = loadModule(
    pilotSource.replace('export async function buildSurveyPilot', 'async function buildSurveyPilot') +
      '\nexport {buildSurveyPilot};', {
      imports: {
        'three/webgpu': THREE,
        'three/addons/utils/BufferGeometryUtils.js': {mergeGeometries() {throw Error('Road-only fixture must not invent buildings');}},
        './nyc-survey.mjs': {...geo,loadPilot:async() => raw},
        './survey-ground.mjs': ground,
        './nyc-signals.mjs': {loadSignalLocations:async() => [],signalsInTile:() => []},
        './nyc-street-types.mjs': types
      }, globals:{document,console}, filename:'survey-pilot.js'
    });
  const scene = new THREE.Scene();
  const boroughs = {group:new THREE.Group(),landAt:() => ({borough:'si',filler:false}),surveyTerrain:{sample:terrain}};
  const pilot = await buildSurveyPilot(scene,boroughs,'staten');
  const group = scene.getObjectByName('UGNSurveyPilot');
  const surface = color => group.children.find(mesh => mesh.isMesh && !mesh.isInstancedMesh && mesh.material.color?.getHex() === color);
  return {pilot,scene,group,terrain,road:surface(0x383b3b),sidewalk:surface(0x99958c),markings:surface(0xbeb9a4)};
}

test('CSCL ground level is 13, with unknown, mixed, elevated and underground levels excluded', async () => {
  const {isAtGradeStreet,isSurfaceRoad} = await import('../js/nyc-street-types.mjs');
  assert.equal(isSurfaceRoad(recorded[0]),true);
  assert.equal(isSurfaceRoad({...recorded[0],levels:['13','13'],roadType:'1'}),true);
  for (const levels of [[0,0],[9,9],[17,17],[13,17],[9,13],[13,null],[null,null],[99,99],[],[13]]) {
    assert.equal(isAtGradeStreet({...recorded[0],levels}),false,JSON.stringify(levels));
    assert.equal(isSurfaceRoad({...recorded[0],levels}),false);
  }
  for (const roadType of [3,4,5,6,7,11,12,14,null,''])
    assert.equal(isSurfaceRoad({...recorded[0],roadType}),false,'non-surface type '+roadType);
  for (const width of [null,NaN,0,1.9,80.1])
    assert.equal(isSurfaceRoad({...recorded[0],width}),false,'invalid or unknown width '+width);
});

test('production survey builder creates measured-width road and sidewalk vertices for an actual at-grade street', async () => {
  const built = await build([recorded[0]]);
  try {
    assert.ok(built.road,'HOWARD AVE must generate an actual Three road mesh');
    assert.ok(built.sidewalk,'restored streets also generate their sidewalk mesh');
    assert.ok(built.markings);
    const points = recorded[0].points, width = recorded[0].width;
    const expectedSteps = points.slice(1).reduce((n,b,i) => n + Math.ceil(Math.hypot(b.x-points[i].x,b.z-points[i].z)/8),0);
    const position = built.road.geometry.getAttribute('position');
    assert.equal(position.count,expectedSteps*6);
    assert.equal(built.sidewalk.geometry.getAttribute('position').count,position.count*2);
    assert.equal(built.road.geometry.getAttribute('normal').count,position.count);
    for (let i=0;i<position.count;i+=6) {
      const pavedWidth = Math.hypot(position.getX(i+2)-position.getX(i+1),position.getZ(i+2)-position.getZ(i+1));
      assert.ok(Math.abs(pavedWidth-width)<.005,'road width must remain the recorded metres');
    }
    for (let i=0;i<position.count;i++) {
      assert.ok(Number.isFinite(position.getX(i)) && Number.isFinite(position.getZ(i)));
      assert.ok(Math.abs(position.getY(i)-(built.terrain(position.getX(i),position.getZ(i))+.16))<.00001,
        'road vertices must follow the same terrain sampler as the survey ground');
    }
    assert.ok(Math.abs((position.getX(0)+position.getX(5))/2-points[0].x)<.003);
    assert.ok(Math.abs((position.getZ(0)+position.getZ(5))/2-points[0].z)<.003);
    assert.equal(built.pilot.colliders.length,0,'road correction must not create building collisions');
  } finally {built.pilot.dispose();}
  assert.equal(built.scene.getObjectByName('UGNSurveyPilot'),undefined);
});

test('the production survey builder never flattens elevated, underground, ferry or unknown-grade geometry', async () => {
  const excluded = [recorded[1],recorded[2],
    {...recorded[0],roadType:3},{...recorded[0],roadType:4},{...recorded[0],roadType:14},
    {...recorded[0],levels:[null,null]},{...recorded[0],levels:[13,17]},{...recorded[0],levels:[0,0]}];
  const built = await build(excluded);
  try {
    assert.equal(built.road,undefined);
    assert.equal(built.sidewalk,undefined);
    assert.equal(built.markings,undefined);
    assert.equal(built.group.children.filter(object => object.isSprite).length,0,'excluded roads must not get road signs');
  } finally {built.pilot.dispose();}
});
