import {toLonLat,toWorld} from './nyc-survey.mjs';
// Decode only validated, north-up WGS84 survey data; missing samples never become invented heights.
export function createHeightSampler(meta,values){
 const {width:w,height:h,transform:t}=meta;
 if(meta.crs!=='EPSG:4326'||!Array.isArray(t)||t.length!==6||t[1]!==0||t[3]!==0||t[0]<=0||t[4]>=0||!Number.isInteger(w)||!Number.isInteger(h)||values.length!==w*h)throw Error('Invalid DEM georeferencing');
 return (x,z)=>{
 const [lon,lat]=toLonLat(x,z),u=(lon-t[2])/t[0]-.5,v=(lat-t[5])/t[4]-.5;
 const i=Math.floor(u),j=Math.floor(v);
 if(i<0||j<0||i+1>=w||j+1>=h)return null;
 const a=values[j*w+i],b=values[j*w+i+1],c=values[(j+1)*w+i],d=values[(j+1)*w+i+1];
 if(![a,b,c,d].every(Number.isFinite))return null;
 const f=u-i,g=v-j;
 return (a*(1-f)+b*f)*(1-g)+(c*(1-f)+d*f)*g;
 };
}
export async function loadTerrain(fetcher=fetch){
 const base=new URL('./js/terrain/',document.baseURI);
 const [m,r]=await Promise.all([fetcher(new URL('nyc-dem.json',base)),fetcher(new URL('nyc-dem.f32.gz',base))]);
 if(!m.ok||!r.ok)throw Error('Survey terrain not deployed');
 const meta=await m.json();
 const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 return {meta,sample:createHeightSampler(meta,new Float32Array(data))};
}
// A shared sampler ensures road meshes, terrain and building collision use the same elevations.
export function terrainPatch(tile,sample,isLand,steps=16){
 const [west,south,east,north]=tile.bounds,points=[],indices=[];
 for(let j=0;j<=steps;j++)for(let i=0;i<=steps;i++){
 const p=toWorld(west+(east-west)*i/steps,south+(north-south)*j/steps);
 const y=isLand(p.x,p.z)?sample(p.x,p.z):null;
 points.push({x:p.x,y,z:p.z});
 }
 for(let j=0;j<steps;j++)for(let i=0;i<steps;i++){
 const a=j*(steps+1)+i,b=a+1,c=a+steps+1,d=c+1;
 for(const tri of [[a,c,b],[b,c,d]])if(tri.every(k=>Number.isFinite(points[k].y)))indices.push(...tri);
 }
 return {points,indices};
}
