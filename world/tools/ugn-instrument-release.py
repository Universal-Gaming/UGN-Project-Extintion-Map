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
    // The non-clustered backend expands lights into individual shader uniforms.
    // Disable all local lights for the first compatibility pass, including traffic
    // and highway headlights. Sun, sky, emissive surfaces and models remain intact.
    let disabled=0;const types={};
    scene.traverse(o=>{
      if(!o.isLight||(!o.isPointLight&&!o.isSpotLight&&!o.isRectAreaLight))return;
      o.visible=false;
      disabled++;types[o.type]=(types[o.type]||0)+1;
    });
    window.UGNDebug?.log('gpu','Reduced lighting pool (all local lights)',JSON.stringify({disabled,types}));
    console.warn('UGN reduced lighting pool: '+JSON.stringify({disabled,types}));
  }
  scene.updateMatrixWorld(true);''')
    # Keep the compatibility light set fixed even if simulation changes light visibility.
    s=s.replace('    renderPipeline.render();','''    if(reducedGraphics){
      scene.traverse(o=>{if(o.isPointLight||o.isSpotLight||o.isRectAreaLight)o.visible=false;});
    }
    renderPipeline.render();''')
    # Report the actual visible scene workload at the first render boundary.
    s=s.replace('window.UGNDebug?.log("gpu","renderPipeline.render entered");','''let meshes=0,instances=0,lights=0;
      scene.traverseVisible(o=>{if(o.isMesh)meshes++;if(o.isInstancedMesh)instances+=o.count;if(o.isLight)lights++;});
      window.UGNDebug?.log("gpu","renderPipeline.render entered",JSON.stringify({meshes,instances,lights}));''')
    path.write_text(s)
