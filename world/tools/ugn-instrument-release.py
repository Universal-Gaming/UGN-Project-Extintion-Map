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
    path.write_text(s)
