// Explicit, independent experiments. Default values match the validated checkpoint.
export function renderExperiment(params){
 const benchmark=params.get('benchmark')==='midtown'?'midtown':null;
 return {benchmark,staticCell:params.get('batching')==='wide'?1500:1000,shadowCell:params.get('shadowcells')==='compact'?250:500};
}
// Preserve the original sea-level clearance, but allow surveyed ground and bridge elevation.
export function helicopterFloor(ground){return Math.max(0.25,(Number.isFinite(ground)?ground:0)+0.25);}
