const MiB=1024*1024;
export function deviceProfile(device){
 if(!device?.limits||!device.features)throw Error('WebGPU device unavailable');
 const limits={};
 for(const key of ['maxBufferSize','maxStorageBufferBindingSize','maxTextureDimension2D','maxTextureArrayLayers','maxColorAttachments','maxColorAttachmentBytesPerSample','maxStorageBuffersPerShaderStage','maxBindGroups']){
 const n=device.limits[key];if(Number.isFinite(n))limits[key]=n;
 }
 const core=device.features.has('core-features-and-limits');
 const buffer=Math.min(32*MiB,limits.maxBufferSize||16*MiB);
 return {core,limits,features:[...device.features],maxBufferBytes:buffer,maxTileBytes:Math.min(24*MiB,buffer),tileBudgetBytes:core?192*MiB:96*MiB,maxTiles:core?9:6,maxFrames:core?2:1};
}
// This estimates tile-owned payloads, NOT driver memory or total GPU VRAM.
export function estimateResources(root){
 const seen=new Set(),materials=new Set(),textures=new Set();
 let bytes=0,largestBuffer=0,maxTextureDimension=0;
 function array(a){
 const data=a?.array||a?.data?.array;if(!data||seen.has(data.buffer))return;
 seen.add(data.buffer);bytes+=data.buffer.byteLength;largestBuffer=Math.max(largestBuffer,data.buffer.byteLength);
 }
 root.traverse(o=>{
 const g=o.geometry;if(g){array(g.index);for(const a of Object.values(g.attributes||{}))array(a);}
 array(o.instanceMatrix);array(o.instanceColor);
 for(const m of (Array.isArray(o.material)?o.material:[o.material])){
 if(!m||materials.has(m))continue;materials.add(m);
 for(const t of Object.values(m)){if(!t?.isTexture||textures.has(t))continue;textures.add(t);
 const image=t.image;const w=image?.width||0,h=image?.height||0;
 maxTextureDimension=Math.max(maxTextureDimension,w,h);bytes+=Math.ceil(w*h*4*(t.generateMipmaps?4/3:1));
 }
 }
 });
 return {bytes,largestBuffer,maxTextureDimension,materials:materials.size,textures:textures.size};
}
export class TileBudget{
 constructor(profile){this.profile=profile;this.entries=new Map();}
 get bytes(){return [...this.entries.values()].reduce((a,b)=>a+b,0);}
 admits(id,r,replacing=null){
 if(r.bytes>this.profile.maxTileBytes||r.largestBuffer>this.profile.maxBufferBytes||r.maxTextureDimension>(this.profile.limits.maxTextureDimension2D||4096))return false;
 const victim=replacing!==null&&replacing!==id&&this.entries.has(replacing);
 return this.bytes-(this.entries.get(id)||0)-(victim?this.entries.get(replacing):0)+r.bytes<=this.profile.tileBudgetBytes&&(this.entries.has(id)||this.entries.size-(victim?1:0)<this.profile.maxTiles);
 }
 reserve(id,r){if(!this.admits(id,r))return false;this.entries.set(id,r.bytes);return true;}
 release(id){this.entries.delete(id);}
}
export class FrameGate{
 constructor(max=2){this.max=max;this.pending=0;}
 canSubmit(){return this.pending<this.max;}
 submit(promise){this.pending++;return Promise.resolve(promise).finally(()=>{this.pending--;});}
}
export function detailVisible(distance,wasVisible){return distance<(wasVisible?420:320);}
export function nextScale(current,frameMs){if(frameMs>24)return Math.max(.5,current-.05);if(frameMs<13)return Math.min(1,current+.025);return current;}
