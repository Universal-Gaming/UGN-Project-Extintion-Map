import {toWorld,inside} from './nyc-survey.mjs';
let pending;
export async function loadSignalLocations(fetcher=fetch){
 if(pending)return pending;
 pending=(async()=>{
 const response=await fetcher('https://data.cityofnewyork.us/resource/xc4v-ntf4.json?$limit=10000&$select=the_geom,main_street,cross_stree',{signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Signal dataset HTTP '+response.status);
 const rows=await response.json();
 if(!Array.isArray(rows)||rows.length<1000||rows.length>=10000)throw Error('Incomplete pedestrian signal inventory');
 const unique=new Map();
 for(const r of rows){
 const ll=r.the_geom?.coordinates;
 if(!Array.isArray(ll)||ll.length!==2||!ll.every(Number.isFinite)||!inside(ll,[-74.27,40.49,-73.69,40.92]))continue;
 const key=ll.map(n=>n.toFixed(6)).join(',');
 unique.set(key,{ll,...toWorld(...ll),main:r.main_street||'',cross:r.cross_stree||''});
 }
 if(unique.size<1000)throw Error('Signal coordinates missing');
 return [...unique.values()];
 })().catch(e=>{pending=null;throw e;});
 return pending;
}
export function signalsInTile(records,bounds){return records.filter(p=>inside(p.ll,bounds));}
