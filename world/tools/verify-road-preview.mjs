import {createRequire} from 'node:module';
import {mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {createReadStream, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {resolve, extname, sep} from 'node:path';
// Optional verification tool: dependencies are supplied separately from the game.
const {default: Chromium} = await import(process.env.PREVIEW_CHROMIUM_MODULE || '@sparticuz/chromium');

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PREVIEW_PLAYWRIGHT_MODULE || 'playwright');
const mode = process.argv[2] || 'component';
const componentMode = mode === 'component' || mode === 'enrichment';
// Some headless hosts cannot connect directly from Chromium even though the
// Node network transport can. An opt-in relay returns the actual service bytes;
// it is recorded explicitly and is not evidence of direct browser connectivity.
const sourceRelay = process.env.PREVIEW_SOURCE_RELAY === '1';
const label = process.argv[3] || mode;
const root = resolve(process.env.PREVIEW_ROOT || '../build71-road-preview/world');
const output = resolve(process.env.PREVIEW_EVIDENCE || '../road-browser', label);
await mkdir(output, {recursive: true});
const events = [], started = performance.now();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function record(type, value) {
  events.push({ms: Math.round(performance.now() - started), type, value});
  writeFileSync(output + '/events.json', JSON.stringify(events, null, 2));
  console.log(type, typeof value === 'string' ? value : JSON.stringify(value));
}
async function bounded(promise, ms, name) {
  let timer;
  try {return await Promise.race([promise, new Promise((_, reject) => {timer = setTimeout(() => reject(Error(name + ' timeout')), ms);})]);}
  finally {clearTimeout(timer);}
}
const types = {'.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css',
  '.json':'application/json', '.gz':'application/gzip', '.png':'image/png', '.svg':'image/svg+xml'};
const harness = `<!doctype html><meta charset="utf-8"><title>Production neighborhood geometry inspection</title>
<style>html,body{margin:0;background:#101820;color:#dfe8ee;font:16px system-ui}header{padding:16px 22px}h1{font-size:21px;margin:0 0 5px}p{font-size:14px;margin:0;color:#aabeca}canvas{display:block;width:960px;height:640px}#status{padding:12px 22px;font-size:14px}</style>
<script type="importmap">{"imports":{"three":"./vendor/three/build/three.webgpu.js","three/webgpu":"./vendor/three/build/three.webgpu.js","three/tsl":"./vendor/three/build/three.tsl.js","three/addons/":"./vendor/three/examples/jsm/"}}</script>
<header><h1>Project: Extinction — measured neighborhood inspection</h1><p>Production footprints, roads, city DEM and coast mask · offscreen WebGPU rendering · component view</p></header>
<canvas id="view" width="960" height="640"></canvas><div id="status">Loading verified nearby cells…</div>
<script type="module">
import * as THREE from 'three/webgpu';
import {buildSurveyPilot} from './js/survey-pilot.js';
import {boroughLandAt} from './js/boroughs.js';
import {loadTerrain} from './js/nyc-terrain.mjs';
import {tileAt,toWorld,loadBuildingEnrichment} from './js/nyc-survey.mjs';
import {installConcreteWGSLFloats} from './js/ugn-wgsl-floats.mjs';
const params=new URLSearchParams(location.search),lon=Number(params.get('lon')||-73.83),lat=Number(params.get('lat')||40.76);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x7396a9);
scene.add(new THREE.HemisphereLight(0xd9efff,0x4e5045,2.2));
const sun=new THREE.DirectionalLight(0xfff2d6,2.4);sun.position.set(-500,900,400);scene.add(sun);
const renderer=new THREE.WebGPURenderer({antialias:false});renderer.setSize(960,640);renderer.setPixelRatio(1);
await renderer.init();installConcreteWGSLFloats(renderer.backend);
globalThis.componentGPU={backend:renderer.backend.isWebGPUBackend?'webgpu':'other',lost:[],errors:[]};
renderer.backend.device.lost.then(info=>componentGPU.lost.push({reason:info.reason,message:info.message}));
renderer.backend.device.addEventListener('uncapturederror',event=>componentGPU.errors.push(event.error.message));
const terrain=await loadTerrain(),boroughs={group:new THREE.Group(),landAt:boroughLandAt,surveyTerrain:terrain};
const center=tileAt(lon,lat),values=[],tiles=[];
for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
 const tile=tileAt(center.center[0]+dx*.004,center.center[1]+dz*.003);
 if(!tile)continue;
 const value=await buildSurveyPilot(scene,boroughs,tile);values.push(value);
 tiles.push({id:tile.id,bounds:tile.bounds,coverage:value.data.coverage,streets:value.data.streets.length,
  sourceIds:[...new Set(value.data.streets.map(road=>road.sourceId))],buildings:value.data.buildings.length});
}
globalThis.enrichmentResult=null;
if(params.get('enrich')==='1'){
 const index=tiles.findIndex(tile=>tile.id===center.id),value=values[index];
 if(!value||value.data.coverage!=='roads-only')throw Error('Live enrichment probe requires an unexpanded center cell');
 const roads=value.data.streets,groundAt=value.groundAt,roadMeshes=[];
 scene.traverse(object=>{if(object.isMesh&&object.material?.color?.getHex()===0x383b3b)roadMeshes.push(object.uuid);});
 const result=await loadBuildingEnrichment(center,undefined,{signal:AbortSignal.timeout(45000)});
 const colliders=value.enrichBuildings(result),retained=[];
 scene.traverse(object=>{if(object.isMesh&&object.material?.color?.getHex()===0x383b3b)retained.push(object.uuid);});
 globalThis.enrichmentResult={tileId:center.id,buildingSource:result.buildingSource,sourceCounts:result.sourceCounts,
  measuredBuildings:value.data.buildings.length,addedColliders:colliders.length,
  retainedRoadGeometry:JSON.stringify(roadMeshes)===JSON.stringify(retained)&&roads===value.data.streets,
  retainedGroundQuery:groundAt===value.groundAt,duplicateAdditions:value.enrichBuildings(result).length};
 tiles[index].coverage=value.data.coverage;tiles[index].buildings=value.data.buildings.length;
}
const world=toWorld(lon,lat),ground=terrain.sample(world.x,world.z)||0;
const geometryStats={meshes:0,vertices:0,triangles:0};
scene.traverse(object=>{if(!object.isMesh)return;geometryStats.meshes++;const positions=object.geometry.getAttribute('position');geometryStats.vertices+=positions?.count||0;geometryStats.triangles+=(object.geometry.getIndex()?.count||positions?.count||0)/3;});
const camera=new THREE.PerspectiveCamera(48,960/640,.1,6000);
const target=new THREE.RenderTarget(960,640,{type:THREE.UnsignedByteType,format:THREE.RGBAFormat,depthBuffer:true});
target.texture.colorSpace=THREE.SRGBColorSpace;
renderer.setRenderTarget(target);
const position=(dx,dy,dz,lookx=world.x,lookz=world.z)=>{camera.position.set(world.x+dx,ground+dy,world.z+dz);camera.lookAt(lookx,ground,lookz);camera.updateMatrixWorld(true);};
async function render(){
 renderer.render(scene,camera);await renderer.backend.device.queue.onSubmittedWorkDone();
 const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,960,640);
 const view=document.querySelector('#view');view.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels),960,640),0,0);
 const samples=new Set();for(let i=0;i<pixels.length;i+=64)samples.add(pixels[i]+','+pixels[i+1]+','+pixels[i+2]);
 globalThis.componentState={tiles,requested:[lon,lat],center:world,ground,frame:globalThis.componentFrame=(globalThis.componentFrame||0)+1,
  camera:{x:camera.position.x,y:camera.position.y,z:camera.position.z},geometryStats,
  pixelSamples:samples.size,gpu:componentGPU,enrichment:globalThis.enrichmentResult,meshNames:scene.children.filter(o=>o.name==='UGNSurveyPilot').map(group=>group.userData.survey)};
 document.querySelector('#status').textContent=tiles.length+' verified cells · '+tiles.reduce((n,t)=>n+t.buildings,0)+' measured building records · '+tiles.reduce((n,t)=>n+t.streets,0)+' clipped street records · camera '+componentState.frame;
 return componentState;
}
position(380,650,620);await render();
globalThis.moveComponentCamera=async()=>{position(-230,230,260,world.x+80,world.z-30);return render();};
globalThis.componentReady=true;
</script>`;

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/component.html') {res.writeHead(200, {'Content-Type':'text/html'});res.end(harness);return;}
    const filePath = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (filePath !== root && !filePath.startsWith(root + sep)) {res.writeHead(403);res.end();return;}
    const file = (await stat(filePath)).isDirectory() ? resolve(filePath, 'index.html') : filePath;
    res.writeHead(200, {'Content-Type':types[extname(file)] || 'application/octet-stream'});
    createReadStream(file).pipe(res);
  } catch {res.writeHead(404);res.end('Not found');}
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({executablePath:await Chromium.executablePath(),headless:true,timeout:20000,
  args:['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-unsafe-webgpu','--ignore-gpu-blocklist']});
const page = await browser.newPage({viewport:{width:1004,height:770},deviceScaleFactor:1});
await page.route('**/*', async route => {
  const url = route.request().url();
  if (url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
  if (mode === 'enrichment' && url.startsWith('https://services2.arcgis.com/IsDCghZ73NgoYoz5/ArcGIS/rest/services/NYC_Building_Footprint/FeatureServer/0/query?')) {
    record('official-building-request',url);
    if(!sourceRelay)return route.continue();
    try {
      const response=await fetch(url,{signal:AbortSignal.timeout(25000)}),body=await response.text();
      record('official-building-relay',{status:response.status,bytes:Buffer.byteLength(body),sha256:hash(Buffer.from(body))});
      return route.fulfill({status:response.status,contentType:response.headers.get('content-type')||'application/json',headers:{'access-control-allow-origin':'*'},body});
    } catch(error) {record('official-building-relay-error',error.message);return route.abort('failed');}
  }
  record('external-request-blocked', url);await route.abort('blockedbyclient');
});
page.on('pageerror', error => record('pageerror', error.message));
page.on('console', message => {
  if (['error','warning'].includes(message.type()) || /probe-stage|Verified DEM|survey/i.test(message.text()))
    record('console:'+message.type(), message.text().slice(0,1200));
});
page.on('requestfailed', request => record('requestfailed', {url:request.url(),failure:request.failure()}));
page.on('response', response => {if(response.status()>=400)record('http-error',{url:response.url(),status:response.status()});});
let smokeReady=false;
await page.exposeBinding('__recordState', (_, state) => {record('game-state', state);if(state.ready==='true')smokeReady=true;});
await page.addInitScript(() => {
  addEventListener('unhandledrejection',event=>{globalThis.componentFailure=String(event.reason?.message||event.reason);});
  addEventListener('error',event=>{globalThis.componentFailure=event.message;});
  let previous='';
  new MutationObserver(() => {
    const state={ready:document.documentElement?.dataset.ugnWorldReady||null,stage:document.querySelector('#loading-status')?.textContent||null};
    const encoded=JSON.stringify(state);if(encoded!==previous){previous=encoded;void globalThis.__recordState(state);}
  }).observe(document,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['data-ugn-world-ready']});
});
const sourceHashes={};
for(const file of ['js/main.js','js/survey-pilot.js','js/survey-ground.mjs','js/survey-stream.js','js/nyc-survey.mjs','js/survey-offline.mjs','js/survey-building-cache.mjs','js/boroughs.js','js/nyc-terrain.mjs','js/ugn-wgsl-floats.mjs','vendor/three/build/three.webgpu.js']){
 const bytes=await readFile(root+'/'+file);sourceHashes[file]={sha256:hash(bytes),bytes:bytes.length};
}
await writeFile(output+'/source-hashes.json',JSON.stringify(sourceHashes,null,2));
record('environment',{browser:browser.version(),mode,root,sourceTransport:sourceRelay?'Node relay of actual official service bytes':'Direct browser network',renderer:'Pinned Three WebGPU / headless Chromium SwiftShader',scope:componentMode?'Production neighborhood component with GPU render-target readback; not full gameplay':'Unmodified full game entry, bounded startup attempt'});
try {
  if(componentMode){
    const lon=process.argv[4]||'-73.83',lat=process.argv[5]||'40.76';
    await page.goto(base+'/component.html?lon='+lon+'&lat='+lat+(mode==='enrichment'?'&enrich=1':''),{waitUntil:'domcontentloaded',timeout:12000});
    await page.waitForFunction(()=>globalThis.componentReady===true||globalThis.componentFailure,{},{timeout:mode==='enrichment'?60000:45000});
    const failure=await page.evaluate(()=>globalThis.componentFailure);if(failure)throw Error(failure);
    const before=await bounded(page.evaluate(()=>globalThis.componentState),4000,'component state');record('component-before',before);
    await page.screenshot({path:output+'/before.png',timeout:5000});
    const after=await bounded(page.evaluate(()=>globalThis.moveComponentCamera()),20000,'camera movement');record('component-after',after);
    await page.screenshot({path:output+'/after-camera.png',timeout:5000});
    const a=hash(await readFile(output+'/before.png')),b=hash(await readFile(output+'/after-camera.png'));
    record('component-result',{rendered:before.pixelSamples>4&&after.pixelSamples>4,cameraChanged:JSON.stringify(before.camera)!==JSON.stringify(after.camera),screenshotsDiffer:a!==b,beforeSHA256:a,afterSHA256:b,externalRequests:events.filter(e=>e.type==='external-request-blocked').length});
    if(mode==='enrichment'&&(!before.enrichment?.retainedRoadGeometry||!before.enrichment?.retainedGroundQuery||before.enrichment?.duplicateAdditions!==0))throw Error('Live enrichment failed to preserve attached roads');
  }else{
    await page.goto(base+'/?diagnostics',{waitUntil:'domcontentloaded',timeout:12000});
    const deadline=performance.now()+38000;
    while(performance.now()<deadline&&!smokeReady)await new Promise(done=>setTimeout(done,1000));
    try {record('game-final-state',await bounded(page.evaluate(()=>({ready:document.documentElement.dataset.ugnWorldReady||null,terrain:document.documentElement.dataset.ugnTerrainReady||null,position:document.documentElement.dataset.ugnPosition||null,stage:document.querySelector('#loading-status')?.textContent})),2000,'full-game state'));}
    catch(error){record('full-game-state-unavailable',error.message);}
    if(smokeReady){await page.screenshot({path:output+'/game-before.png',timeout:5000});await page.keyboard.press('KeyV');await new Promise(done=>setTimeout(done,1500));await page.screenshot({path:output+'/game-camera.png',timeout:5000});}
    record('full-game-result',{ready:smokeReady,boundedSeconds:38,externalRequests:events.filter(e=>e.type==='external-request-blocked').length});
  }
}catch(error){record('check-error',error.stack||error.message);process.exitCode=1;}
finally{await bounded(browser.close(),5000,'browser shutdown').catch(error=>record('shutdown-error',error.message));server.close();}
