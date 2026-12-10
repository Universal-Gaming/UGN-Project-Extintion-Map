const test=require('node:test'),assert=require('node:assert/strict');
test('concretizes only requested scalar float literals, retaining values and other types',async()=>{
 const {concreteFloatLiteral:f}=await import('../js/ugn-wgsl-floats.mjs');
 for(const v of ['0.84','0.22','0.0','-1.5','1e-7','0','1.0e+3'])assert.equal(f('float',v),v+'f');
 for(const v of ['1u','1i','0.1f','f32(0.2)','vec3<f32>(0.2)','NaN'])assert.equal(f('float',v),v);
 assert.equal(f('int','1'),'1');assert.equal(f('uint','1u'),'1u');
});
test('scopes float workaround to WebGPU node builders and preserves receiver',async()=>{
 const {installConcreteWGSLFloats}=await import('../js/ugn-wgsl-floats.mjs');
 const backend={isWebGPUBackend:true,createNodeBuilder(obj){assert.equal(this,backend);return {obj,generateConst(type,value){assert.equal(this.obj,obj);return String(value);}};}};
 const stats={builders:0,literals:0};
 assert.equal(installConcreteWGSLFloats(backend,stats),true);
 const builder=backend.createNodeBuilder('material');
 assert.equal(builder.generateConst('float',0.22),'0.22f');assert.equal(builder.generateConst('int',2),'2');
 assert.deepEqual(stats,{builders:1,literals:1});
 assert.equal(installConcreteWGSLFloats({isWebGPUBackend:false}),false);
});
