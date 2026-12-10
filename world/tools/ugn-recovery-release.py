"""Apply a minimal, opt-in startup recovery patch to the pinned public release."""
from pathlib import Path
import sys

root=Path(sys.argv[1])
main=root/"js/main.js"
atlas=root/"js/nyc-map.js"
html=root/"index.html"

def replace(s, old, new):
    if s.count(old)!=1:
        raise ValueError("Unexpected release source anchor: "+old[:100])
    return s.replace(old,new,1)

s=main.read_text()
s=replace(s,"  const diagnosticsEnabled=new URLSearchParams(location.search).has('diagnostics');",
"""  const diagnosticsEnabled=new URLSearchParams(location.search).has('diagnostics');
  const recovery=new URLSearchParams(location.search).get('fresh')==='1';
  const playerSaveKey=recovery?'ugn-recovery-player-state':'nyc-player-state';
  let terrainSettled=!recovery;
  let firstFrameReady=false;""")
s=replace(s,"const url=new URL(location.href);url.searchParams.set('graphics','low');","const url=new URL(location.href);url.searchParams.set('graphics','low');url.searchParams.set('fresh','1');url.searchParams.delete('survey');")
s=replace(s,"  try {\n    const {loadTerrain} = await import('./nyc-terrain.mjs');",
"""  async function acquireTerrain(){
  try {
    const {loadTerrain} = await import('./nyc-terrain.mjs');""")
s=replace(s,"boroughs.surveyTerrain=await loadTerrain();","boroughs.surveyTerrain=await loadTerrain((url)=>fetch(url,{signal:AbortSignal.timeout(25000)}));")
s=replace(s,"  } catch(error) { console.warn('Survey terrain unavailable; original terrain retained',error.message); }",
"""  } catch(error) { console.warn('Survey terrain unavailable; original terrain retained',error.message); }
  finally {terrainSettled=true;}
  }
  if(!recovery)await acquireTerrain();""")
s=replace(s,"if (surveyNames.includes(requestedPilot)) {","if (!recovery && surveyNames.includes(requestedPilot)) {")
s=replace(s,"const saved = JSON.parse(localStorage.getItem('nyc-player-state'));","const saved = recovery?null:JSON.parse(localStorage.getItem(playerSaveKey));")
s=replace(s,"localStorage.setItem('nyc-player-state',","localStorage.setItem(playerSaveKey,")
s=replace(s,"setupSceneCulling(scene, cullingRoots, lightingSystem.sunLight.shadow);","setupSceneCulling(scene, cullingRoots, recovery?null:lightingSystem.sunLight.shadow);")
s=replace(s,"    allBlocks: cityBlocks.allBlocks,","    allBlocks: cityBlocks.allBlocks,\n    deferCitywideRoads: recovery,")
s=replace(s,"    if(gpuLost)return;\n    const rawDt","    if(gpuLost||(recovery&&warmedUp&&!firstFrameReady))return;\n    const rawDt")
s=replace(s,"if (surveyStream) {surveyStream.setExtinction","if (surveyStream && (!recovery||(firstFrameReady&&terrainSettled))) {surveyStream.setExtinction")
s=replace(s,"if (warmedUp) updateSceneCulling(cameraSystem.camera.position);","if (warmedUp||recovery) updateSceneCulling(cameraSystem.camera.position);")
s=replace(s,"for (const root of dynamicRoots) root.updateMatrixWorld();","for (const root of dynamicRoots) root?.updateMatrixWorld();")
s=replace(s,"        audioSystem.ready = true;","        audioSystem.ready = true;\n        firstFrameReady=true;\n        if(recovery){void acquireTerrain();mapSystem.startCitywideRoads?.();}")
s=replace(s,"    if (loadingStatus) loadingStatus.textContent = message;","    if (loadingStatus) loadingStatus.textContent = message;\n    document.documentElement.dataset.ugnLoadingStage=name;")

# Default to the staged low-graphics boot. Fresh mode only controls saved state.
s=replace(s,"const recovery=new URLSearchParams(location.search).get('fresh')==='1';",
"""const fresh=new URLSearchParams(location.search).get('fresh')==='1';
  const recovery=new URLSearchParams(location.search).get('graphics')!=='high';""")
s=replace(s,"const playerSaveKey=recovery?'ugn-recovery-player-state':'nyc-player-state';","const playerSaveKey=fresh?'ugn-recovery-player-state':'nyc-player-state';")
s=replace(s,"const saved = recovery?null:JSON.parse(localStorage.getItem(playerSaveKey));","const saved = fresh?null:JSON.parse(localStorage.getItem(playerSaveKey));")
s=replace(s,"if (!recovery && surveyNames.includes(requestedPilot)) {","if (!fresh && surveyNames.includes(requestedPilot)) {")
s=replace(s,"await showLoadingStage('Preparing shadows and the first frame...', 'warmup');","await showLoadingStage(recovery?'Preparing visible city geometry...':'Preparing shadows and the first frame...', 'warmup');")
s=replace(s,"  renderer.setAnimationLoop((now) => {",
"""  // Render a real city frame before starting the simulation or adding any new tiles.
  // This deliberately uses the actual WebGPU renderer, not a placeholder canvas.
  if(recovery){
    cameraSystem.update(.016,0);
    updateSceneCulling(cameraSystem.camera.position);
    for(const root of dynamicRoots)root?.updateMatrixWorld();
    await showLoadingStage('Submitting first visible WebGPU frame...', 'warmup',false);
    renderPipeline.render();
    await showLoadingStage('Waiting for first WebGPU submission...', 'gpu',false);
    let timeout;
    try{
      await Promise.race([
        renderer.backend.device.queue.onSubmittedWorkDone(),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('First WebGPU submission timed out')),60000);})
      ]);
    }finally{clearTimeout(timeout);}
    if(gpuLost)return;
    warmedUp=true;
    firstFrameReady=true;
    markInit('firstFrame');
    setLoadingProgress(1);
    loadingOverlay?.classList.add('hidden');
    audioSystem.ready=true;
    document.documentElement.dataset.ugnWorldReady='true';
    void acquireTerrain();
    mapSystem.startCitywideRoads?.();
    lastTime=performance.now();
  }
  await renderer.setAnimationLoop((now) => {""")

main.write_text(s)

s=atlas.read_text()
s=replace(s,"constructor({ controllerManager, cameraSystem, allBlocks = [], onTeleport, onToggle })","constructor({ controllerManager, cameraSystem, allBlocks = [], onTeleport, onToggle, deferCitywideRoads=false })")
old="    if (document.baseURI && typeof fetch === 'function' && typeof DecompressionStream !== 'undefined') loadCitywideRoads().then(data=>{if(elCounts)elCounts.textContent=data.count.toLocaleString('en-US')+' NYC street records · citywide survey';this.fullStaticKey='';this.miniCache=null;}).catch(error=>{if(elCounts)elCounts.textContent='Citywide roads unavailable · original Manhattan map';console.warn(error);});"
new="""    this.startCitywideRoads=()=>{
      if (document.baseURI && typeof fetch === 'function' && typeof DecompressionStream !== 'undefined') return loadCitywideRoads().then(data=>{if(elCounts)elCounts.textContent=data.count.toLocaleString('en-US')+' NYC street records · citywide survey';this.fullStaticKey='';this.miniCache=null;}).catch(error=>{if(elCounts)elCounts.textContent='Citywide roads unavailable · original Manhattan map';console.warn(error);});
    };
    if(!deferCitywideRoads)this.startCitywideRoads();"""
s=replace(s,old,new)
atlas.write_text(s)

s=html.read_text()
anchor='<script type="module" src="./js/main.js"></script>'
guard="""<script>
  window.addEventListener('error',function(e){
    if(document.documentElement.dataset.ugnWorldReady==='true')return;
    if(e.target!==window && e.target?.tagName!=='SCRIPT')return;
    const text=e.message||'Game module failed to download';
    const stage=document.documentElement.dataset.ugnLoadingStage||'module loading';
    const status=document.getElementById('loading-status');
    if(status)status.textContent='Startup error ('+stage+'): '+text;
  },true);
</script>
"""
s=replace(s,anchor,guard+anchor)
html.write_text(s)
