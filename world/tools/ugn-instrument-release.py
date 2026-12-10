"""Instrument built stable and preview copies, keeping source module graph unchanged."""
from pathlib import Path
import sys

for arg in sys.argv[1:]:
    root=Path(arg)
    html=root/'index.html'
    s=html.read_text()
    anchor='<script type="module" src="./js/main.js"></script>'
    assert s.count(anchor)==1
    s=s.replace(anchor,'<script src="./js/ugn-debug.js"></script>\n  '+anchor,1)
    html.write_text(s)
    path=root/'js/main.js'
    s=path.read_text()
    def replace(old,new):
        global s
        assert s.count(old)==1,(arg,old,s.count(old))
        s=s.replace(old,new,1)
    replace('function beginLoadingStage(message, name, glide = true) {','function beginLoadingStage(message, name, glide = true) {\n    window.UGNDebug?.stage(name,message);')
    replace('  await renderer.init();','  window.UGNDebug?.log("gpu","renderer.init begin");\n  await renderer.init();\n  window.UGNDebug?.device(renderer.backend.device);\n  window.UGNDebug?.log("gpu","renderer.init returned");')
    # Mark only the first actual render in each startup path, not every animation frame.
    s=s.replace('    renderPipeline.render();','    if(!window.UGNDebugFirstRender){window.UGNDebugFirstRender=true;window.UGNDebug?.log("gpu","renderPipeline.render entered");}\n    renderPipeline.render();\n    if(!window.UGNDebugFirstReturn){window.UGNDebugFirstReturn=true;window.UGNDebug?.log("gpu","renderPipeline.render returned");}')
    s=s.replace("document.documentElement.dataset.ugnWorldReady='true';","document.documentElement.dataset.ugnWorldReady='true';\n        window.UGNDebug?.log('gpu','First frame ready; overlay dismissed');")
    # Expose first callback entry separately from synchronous render submission.
    replace('renderer.setAnimationLoop((now) => {','renderer.setAnimationLoop((now) => {\n    if(!window.UGNDebugFirstTick){window.UGNDebugFirstTick=true;window.UGNDebug?.log("gpu","Animation loop first callback");}')
    # Reduced rendering uses the standard per-light shader path, not clustered lighting.
    # Keep a fixed small light set so pipeline layouts are stable across frames and browsers.
    replace('  scene.updateMatrixWorld(true);', '''  if(reducedGraphics){
    let retained=0,disabled=0;
    for(const name of ['StoreClusteredLights','StreetClusteredLights']){
      const root=scene.getObjectByName(name);if(!root)continue;
      let spots=0,points=0;
      root.traverse(o=>{
        if(o.isSpotLight){o.visible=spots++<4;}
        else if(o.isPointLight){o.visible=points++<4;}
        else return;
        if(o.visible)retained++;else disabled++;
      });
    }
    window.UGNDebug?.log('gpu','Reduced lighting pool',JSON.stringify({retained,disabled}));
    console.info('UGN reduced lighting pool',{retained,disabled});
  }
  scene.updateMatrixWorld(true);''')
    path.write_text(s)
