import { chromium, firefox, webkit } from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {PNG} from 'pngjs';
const graphics=process.env.UGN_GRAPHICS||'high';
const base=process.env.WORLD_URL||'https://universal-gaming.github.io/UGN-Project-Extintion-Map/world/';
const engine=process.env.UGN_BROWSER||'chromium';
const types={chromium,firefox,webkit,chrome:chromium,edge:chromium};
assert.ok(types[engine],'Unknown browser engine');
const options={headless:true};
if(engine==='chrome')options.channel='chrome';
if(engine==='edge')options.channel='msedge';
if(engine==='chromium'&&process.platform==='linux'){
 if(existsSync('/usr/bin/google-chrome'))options.channel='chrome';
 options.args=['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface','--no-sandbox'];
}
console.log('Testing browser:',engine,process.platform);
const browser=await types[engine].launch(options);
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log('browser',m.type(),m.text().slice(0,800));});
 const errors=[];page.on('console',m=>{if(m.type()==='error'&&/GPUValidationError|device lost|render pipeline creation failed|shader validation error/i.test(m.text()))errors.push(m.text());});page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message);});
 await page.goto(base+'?diagnostics=1&graphics='+graphics+'&survey=brooklyn',{waitUntil:'domcontentloaded',timeout:60000});
 if(process.env.UGN_EXPECTED_REVISION){
 await page.waitForFunction(()=>!!document.documentElement.dataset.ugnRuntimeRevision,{},{timeout:30000});
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.ugnRuntimeRevision),process.env.UGN_EXPECTED_REVISION,'Stale executing JavaScript');
 }
 const gpu=await page.evaluate(async()=>!!(navigator.gpu&&await navigator.gpu.requestAdapter()));
 assert.ok(gpu,'No WebGPU adapter: gameplay was not verified');
 try{
 await page.waitForFunction(()=>document.documentElement.dataset.ugnWorldReady==='true'||!!document.documentElement.dataset.ugnStartupFailure,{},{timeout:180000});
 const failure=await page.evaluate(()=>document.documentElement.dataset.ugnStartupFailure);
 assert.ok(!failure,failure||'');
 }catch(error){await page.screenshot({path:'ugn-startup-failure.png'}).catch(()=>{});throw error;}
 const wgsl=await page.evaluate(()=>JSON.parse(document.documentElement.dataset.ugnWGSLStats||'null'));
 assert.ok(wgsl?.builders>0&&wgsl?.literals>0,'WGSL workaround did not run in actual renderer');
 console.log('Actual WGSL generation counts',JSON.stringify(wgsl));
 await page.waitForFunction(()=>document.documentElement.dataset.ugnTerrainReady==='true',{},{timeout:30000});
 await page.waitForFunction(()=>Number.isFinite(JSON.parse(document.documentElement.dataset.ugnPosition||'{}').terrainHeight),{},{timeout:120000});
 console.log('Survey terrain sampled under active player in Brooklyn');
 await page.locator('#btn-open-map').click();
 await page.locator('#map-view-all').click();
 await page.waitForFunction(()=>document.getElementById('fullmap-counts')?.textContent.includes('citywide survey'),{},{timeout:120000});
 await page.screenshot({path:'ugn-full-map.png'});
 await page.locator('#fullmap-search').fill('Flatbush Avenue');
 await page.locator('#fullmap-search').fill('');
 await page.locator('#close-fullmap-btn').click();
 await page.locator('#mode-helicopter').click();
 const pos=()=>page.evaluate(()=>JSON.parse(document.documentElement.dataset.ugnPosition));
 const before=await pos();
 await page.keyboard.down('w');await page.waitForTimeout(2000);await page.keyboard.up('w');
 const after=await pos();
 assert.equal(after.mode,'helicopter');
 assert.ok(Math.hypot(after.x-before.x,after.z-before.z,after.y-before.y)>.01,'Movement did not change position');
 const shot=await page.screenshot({path:'ugn-playable-world.png'});
 const png=PNG.sync.read(shot);let count=0,visible=0;const colors=new Set();
 // Central viewport excludes HUD, minimap and controls.
 for(let y=Math.floor(png.height*.2);y<png.height*.76;y+=4)for(let x=Math.floor(png.width*.18);x<png.width*.82;x+=4){
 const i=(y*png.width+x)*4,r=png.data[i],g=png.data[i+1],b=png.data[i+2];count++;
 if(Math.max(r,g,b)>25)visible++;
 colors.add((r>>4)*256+(g>>4)*16+(b>>4));
 }
 console.log(JSON.stringify({graphics,visibleFraction:visible/count,colors:colors.size}));
 assert.ok(visible/count>.15&&colors.size>20,'Rendered viewport is blank or lacks scene detail');
 const profile=await page.evaluate(()=>JSON.parse(document.documentElement.dataset.ugnGpuProfile||'null'));
 assert.ok(profile?.limits?.maxBufferSize>0,'Actual GPU device profile missing');
 async function assertBudget(){
 const stats=await page.evaluate(()=>JSON.parse(document.documentElement.dataset.ugnResources||'null'));
 assert.ok(stats&&stats.tiles<=profile.maxTiles&&stats.estimatedBytes<=profile.tileBudgetBytes&&stats.pendingFrames<=profile.maxFrames,'GPU budget exceeded or diagnostics unavailable');
 return stats;
 }
 await assertBudget();
 // Sustain a real movement workload and verify resource bounds during exploration.
 const explorationStart=await pos();
 try{
 await page.keyboard.down('w');
 for(let i=0;i<6;i++){await page.waitForTimeout(5000);await assertBudget();}
 }finally{await page.keyboard.up('w');}
 const performanceReport=await page.evaluate(()=>JSON.parse(document.documentElement.dataset.ugnPerformance||'null'));
 assert.ok(performanceReport?.samples>0&&performanceReport.fps>0&&performanceReport.frameMs.p99>=performanceReport.frameMs.p50,'Missing valid frame metrics');
 assert.ok(Number.isFinite(performanceReport.renderer?.render?.drawCalls)&&Number.isFinite(performanceReport.renderer?.memory?.total),'Missing renderer counters');
 console.log('Foreground performance',JSON.stringify(performanceReport));
 const explorationEnd=await pos();
 assert.ok(Math.hypot(explorationEnd.x-explorationStart.x,explorationEnd.z-explorationStart.z,explorationEnd.y-explorationStart.y)>.1,'Extended movement stalled');
 await page.screenshot({path:'ugn-extended-exploration.png'});
 assert.deepEqual(errors,[]);
 // Warm startup in the same context preserves HTTP and survey caches.
 await page.reload({waitUntil:'domcontentloaded',timeout:60000});
 await page.waitForFunction(()=>document.documentElement.dataset.ugnWorldReady==='true'||!!document.documentElement.dataset.ugnStartupFailure,{},{timeout:180000});
 assert.ok(!(await page.evaluate(()=>document.documentElement.dataset.ugnStartupFailure)),'Warm startup failed');
 await page.waitForFunction(()=>!!document.documentElement.dataset.ugnResources,{},{timeout:30000});
 await assertBudget();
 const warmShot=await page.screenshot({path:'ugn-warm-start.png'});
 const warm=PNG.sync.read(warmShot);let bright=0,all=0;const palette=new Set();
 for(let y=Math.floor(warm.height*.2);y<warm.height*.76;y+=4)for(let x=Math.floor(warm.width*.18);x<warm.width*.82;x+=4){
 const i=(y*warm.width+x)*4,r=warm.data[i],g=warm.data[i+1],b=warm.data[i+2];all++;if(Math.max(r,g,b)>25)bright++;palette.add((r>>4)*256+(g>>4)*16+(b>>4));
 }
 assert.ok(bright/all>.15&&palette.size>20,'Warm startup rendered a blank viewport');
 assert.deepEqual(errors,[]);
 console.log('Cold and warm WebGPU startup, atlas, movement, extended exploration and tile budget checks passed');
}finally{await browser.close();}
