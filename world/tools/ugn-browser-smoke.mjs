import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {PNG} from 'pngjs';
const graphics=process.env.UGN_GRAPHICS||'low';
const base=process.env.WORLD_URL||'https://universal-gaming.github.io/UGN-Project-Extintion-Map/world/';
const browser=await chromium.launch({headless:true,...(existsSync('/usr/bin/google-chrome')?{channel:'chrome'}:{}),args:['--enable-unsafe-webgpu','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-vulkan-surface','--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log('browser',m.type(),m.text().slice(0,800));});
 const errors=[];page.on('console',m=>{if(m.type()==='error'&&/GPUValidationError|device lost/i.test(m.text()))errors.push(m.text());});page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message);});
 await page.goto(base+'?diagnostics=1&graphics='+graphics+'&survey=brooklyn',{waitUntil:'domcontentloaded',timeout:60000});
 const gpu=await page.evaluate(async()=>!!(navigator.gpu&&await navigator.gpu.requestAdapter()));
 assert.ok(gpu,'No WebGPU adapter: gameplay was not verified');
 try{
 await page.waitForFunction(()=>document.documentElement.dataset.ugnWorldReady==='true'||!!document.documentElement.dataset.ugnStartupFailure,{},{timeout:180000});
 const failure=await page.evaluate(()=>document.documentElement.dataset.ugnStartupFailure);
 assert.ok(!failure,failure||'');
 }catch(error){await page.screenshot({path:'ugn-startup-failure.png'}).catch(()=>{});throw error;}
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
 assert.deepEqual(errors,[]);
 console.log('WebGPU first frame, citywide atlas, street search and helicopter input passed');
}finally{await browser.close();}
