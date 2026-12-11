import {tileAt,toLonLat,toWorld,inside,canonicalOfflineTile} from './nyc-survey.mjs';
import {buildSurveyPilot} from './survey-pilot.js';
// Citywide opt-in/default streaming: at most nine nearby outer-borough tiles, one request in flight.
export function createSurveyStream(scene,boroughs,controller,{name,initial,report=()=>{}}){
 const active=new Map(),retry=new Map();let busy=false,next=0,desired=new Map(),extinction=false;
 if(initial){
 // An offline named pilot is one verified grid tile, not the wider live pilot
 // window. Reuse it under its canonical ID so neighboring tiles can load now.
 const tile=initial.source==='offline'?canonicalOfflineTile(initial.data):null;
 active.set(tile?tile.id:name,initial);
 }
 function remove(id,value){
 const gone=new Set(value.colliders),list=controller.colliders;
 for(let i=list.length-1;i>=0;i--)if(gone.has(list[i]))list.splice(i,1);
 controller._colliderCells=null;value.dispose();active.delete(id);
 }
 function isOuter(x,z){const land=boroughs.landAt(x,z);return !!land&&!land.filler&&['brooklyn','queens','bronx','si','upper'].includes(land.borough);}
 async function load(tile){
 busy=true;
 try{
 const value=await buildSurveyPilot(scene,boroughs,tile);
 if(!desired.has(tile.id)){value.dispose();return;}
 controller.colliders.push(...value.colliders);controller._colliderCells=null;active.set(tile.id,value);value.setExtinction?.(extinction);
 const values=[...active.values()],roadOnly=values.filter(v=>v.data.coverage==='roads-only').length;
 report(roadOnly===active.size?'Road survey · '+roadOnly+' nearby tiles · building surveys pending':
  'NYC survey · '+active.size+' nearby tiles · '+values.reduce((n,v)=>n+v.colliders.length,0)+' building polygons'+
  (roadOnly?' · '+roadOnly+' road tiles; building surveys pending':'')+' · '+(boroughs.surveyTerrain?'survey elevation preview':'flat terrain'));
 }catch(error){retry.set(tile.id,performance.now()+60000);report('Some NYC survey tiles unavailable; original scenery retained.');console.warn('Survey stream',error);}
 finally{busy=false;}
 }
 return {setExtinction(value){if(value===extinction)return;extinction=value;for(const v of active.values())v.setExtinction?.(value);},groundAt(x,z){const ll=toLonLat(x,z);for(const v of active.values())if(inside(ll,v.data.bounds))return v.groundAt(x,z);return null;},update(pos,now){
 if(now<next)return;next=now+1000;
 const [lon,lat]=toLonLat(pos.x,pos.z),center=tileAt(lon,lat);
 const wanted=new Map();
 if(center&&isOuter(pos.x,pos.z)){
 for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
 const tile=tileAt(center.center[0]+dx*.004,center.center[1]+dz*.003);
 if(!tile)continue;
 const p=toWorld(...tile.center);
 if(tile.id===center.id||isOuter(p.x,p.z))wanted.set(tile.id,tile);
 }
 }
 desired=wanted;
 // An explicit pilot is retained until the player moves out of its vicinity, then continuous tiles take over.
 for(const [id,v] of active){if(!id.startsWith('grid-')&&Math.hypot(pos.x-v.center.x,pos.z-v.center.z)<450)return;}
 for(const [id,v] of active)if(!desired.has(id))remove(id,v);
 if(busy||!desired.size)return;
 const missing=[...desired.values()].filter(t=>!active.has(t.id)&&now>=(retry.get(t.id)||0));
 missing.sort((a,b)=>{const aa=toWorld(...a.center),bb=toWorld(...b.center);return Math.hypot(pos.x-aa.x,pos.z-aa.z)-Math.hypot(pos.x-bb.x,pos.z-bb.z);});
 if(missing.length)void load(missing[0]);
 }};
}
