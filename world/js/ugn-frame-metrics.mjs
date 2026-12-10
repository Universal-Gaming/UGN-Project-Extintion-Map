// Bounded foreground submitted-frame telemetry; no GPU readback or driver-VRAM claims.
export class FrameMetrics{
 constructor(capacity=600){this.capacity=capacity;this.samples=[];this.cursor=0;this.last=null;this.skipped=0;}
 reset(){this.samples.length=0;this.cursor=0;this.last=null;this.skipped=0;}
 skip(){this.skipped++;}
 record(now,cpuMs){
 if(!Number.isFinite(now)||!Number.isFinite(cpuMs)||cpuMs<0)return;
 const dt=this.last===null?null:now-this.last;this.last=now;
 if(!(dt>0))return;
 const row={dt,cpuMs};
 if(this.samples.length<this.capacity)this.samples.push(row);
 else{this.samples[this.cursor]=row;this.cursor=(this.cursor+1)%this.capacity;}
 }
 snapshot(){
 const n=this.samples.length;if(!n)return {samples:0,skippedCallbacks:this.skipped};
 const values=this.samples.map(x=>x.dt).sort((a,b)=>a-b),cpu=this.samples.map(x=>x.cpuMs).sort((a,b)=>a-b);
 const sum=values.reduce((a,b)=>a+b,0),q=(v,p)=>v[Math.max(0,Math.ceil(v.length*p)-1)];
 return {samples:n,windowMs:sum,fps:n*1000/sum,frameMs:{p50:q(values,.5),p95:q(values,.95),p99:q(values,.99),max:values[n-1]},cpuRenderMs:{p50:q(cpu,.5),p95:q(cpu,.95),p99:q(cpu,.99)},skippedCallbacks:this.skipped};
 }
}
export function rendererCounters(info){
 const pick=(source,keys)=>Object.fromEntries(keys.filter(k=>Number.isFinite(source?.[k])).map(k=>[k,source[k]]));
 return {render:pick(info?.render,['frameCalls','drawCalls','triangles','points','lines']),compute:pick(info?.compute,['frameCalls']),memory:pick(info?.memory,['geometries','textures','programs','renderTargets','attributes','attributesSize','indexAttributesSize','storageAttributesSize','uniformBuffersSize','texturesSize','total'])};
}
