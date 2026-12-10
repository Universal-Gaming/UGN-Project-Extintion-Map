const test=require('node:test'),assert=require('node:assert/strict');
test('render experiments retain baseline cell sizes and independently opt in',async()=>{
 const {renderExperiment}=await import('../js/ugn-render-experiment.mjs');
 assert.deepEqual(renderExperiment(new URLSearchParams()),{benchmark:null,staticCell:1000,shadowCell:500});
 assert.deepEqual(renderExperiment(new URLSearchParams('benchmark=midtown&batching=wide')),{benchmark:'midtown',staticCell:1500,shadowCell:500});
 assert.deepEqual(renderExperiment(new URLSearchParams('shadowcells=compact')),{benchmark:null,staticCell:1000,shadowCell:250});
 assert.deepEqual(renderExperiment(new URLSearchParams('batching=invalid&shadowcells=invalid')),{benchmark:null,staticCell:1000,shadowCell:500});
});
test('helicopter clearance follows positive surveyed terrain while retaining sea-level floor',async()=>{
 const {helicopterFloor}=await import('../js/ugn-render-experiment.mjs');
 assert.equal(helicopterFloor(0),0.25);assert.equal(helicopterFloor(null),0.25);assert.equal(helicopterFloor(NaN),0.25);assert.equal(helicopterFloor(-8),0.25);assert.equal(helicopterFloor(17.598908390486248),17.848908390486248);
});
