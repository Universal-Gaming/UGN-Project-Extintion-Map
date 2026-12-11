// Workaround for abstract-float validation errors in generated WGSL on Firefox/Naga.
// Three.js pinned WGSLNodeBuilder inherits NodeBuilder.generateConst, which emits
// unsuffixed literals even when the requested scalar type is explicitly float.
const decimal=/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
export function concreteFloatLiteral(type,snippet){
 return type==='float'&&typeof snippet==='string'&&decimal.test(snippet)?snippet+'f':snippet;
}
export function installConcreteWGSLFloats(backend,stats={builders:0,literals:0}){
 if(!backend?.isWebGPUBackend||typeof backend.createNodeBuilder!=='function')return false;
 const create=backend.createNodeBuilder;
 backend.createNodeBuilder=function(...args){
 const builder=create.apply(this,args),generate=builder.generateConst;
 stats.builders++;
 builder.generateConst=function(type,value){
 const original=generate.call(this,type,value),result=concreteFloatLiteral(type,original);
 if(result!==original)stats.literals++;
 return result;
 };
 return builder;
 };
 return true;
}
