import {toLonLat,inside} from './nyc-survey.mjs';
import {selectSurveyTiles} from './survey-selection.mjs';
import {buildSurveyPilot} from './survey-pilot.js';
import {TileBudget} from './ugn-gpu-budget.mjs';
// Citywide opt-in/default streaming: at most nine nearby outer-borough tiles, one request in flight.
export function createSurveyStream(scene,boroughs,controller,{name,initial,profile,report=()=>{}}){
 const budget=new TileBudget(profile);
 const active=new Map(),retry=new Map(),empty=new Map();let busy=false,next=0,desired=new Map(),extinction=false;
 const counts={requested:0,attached:0,evicted:0,failed:0,deferred:0,discarded:0,empty:0};
 let lastTile=null,lastEvictionMs=0;
 let focus={x:0,z:0};
 function victim(){return [...active].filter(([id])=>!desired.has(id)).sort((a,b)=>Math.hypot(focus.x-b[1].center.x,focus.z-b[1].center.z)-Math.hypot(focus.x-a[1].center.x,focus.z-a[1].center.z))[0];}
 if(initial)active.set(name,initial);
 function remove(id,value){
 const started=performance.now();
 const gone=new Set(value.colliders),list=controller.colliders;
 for(let i=list.length-1;i>=0;i--)if(gone.has(list[i]))list.splice(i,1);
 controller._colliderCells=null;value.dispose();active.delete(id);budget.release(id);counts.evicted++;lastEvictionMs=performance.now()-started;
 }
 function isOuter(x,z){const land=boroughs.landAt(x,z);return !!land&&!land.filler&&['brooklyn','queens','bronx','si','upper'].includes(land.borough);}
 async function load(tile){
 busy=true;counts.requested++;const began=performance.now();
 try{
 const value=await buildSurveyPilot(scene,boroughs,tile,{profile});
 if(!desired.has(tile.id)){value.dispose();counts.discarded++;return;}
 const old=budget.admits(tile.id,value.resource)?null:victim();
 if(!budget.admits(tile.id,value.resource,old?.[0]??null)){counts.deferred++;value.dispose();retry.set(tile.id,performance.now()+15000);report('Survey tile deferred by resource budget');return;}
 // Keep existing scenery until a detached replacement passes admission. Never exceed resident limits.
 if(old)remove(...old);
 if(!budget.reserve(tile.id,value.resource)){value.dispose();throw Error('Tile admission changed unexpectedly');}
 const attachStarted=performance.now();
 try{value.attach();}catch(error){budget.release(tile.id);value.dispose();throw error;}
 controller.colliders.push(...value.colliders);controller._colliderCells=null;active.set(tile.id,value);counts.attached++;lastTile={id:tile.id,source:value.source,elapsedMs:Math.round(performance.now()-began),estimatedBytes:value.resource.bytes,attachMs:performance.now()-attachStarted};value.setExtinction?.(extinction);
 report('NYC survey · '+active.size+' nearby tiles · '+[...active.values()].reduce((n,v)=>n+v.colliders.length,0)+' building polygons · '+(boroughs.surveyTerrain?'survey elevation preview':'flat terrain'));
 }catch(error){if(error.code==='EMPTY_TILE'){counts.empty++;empty.set(tile.id,performance.now()+86400000);if(empty.size>4096)empty.delete(empty.keys().next().value);return;}counts.failed++;retry.set(tile.id,performance.now()+60000);report('Some NYC survey tiles unavailable; original scenery retained.');console.warn('Survey stream',error);}
 finally{busy=false;}
 }
 return {stats(){return {tiles:active.size,offlineTiles:[...active.values()].filter(v=>v.source==='offline').length,estimatedBytes:budget.bytes,limitBytes:profile.tileBudgetBytes,desired:desired.size,knownEmpty:empty.size,inFlight:busy?1:0,activeIds:[...active.keys()],counts:{...counts},lastTile,lastEvictionMs};},updateLOD(pos){for(const v of active.values())v.setLOD?.(pos);},setExtinction(value){if(value===extinction)return;extinction=value;for(const v of active.values())v.setExtinction?.(value);},groundAt(x,z){const ll=toLonLat(x,z);for(const v of active.values())if(inside(ll,v.data.bounds))return v.groundAt(x,z);return null;},update(pos,now,look=null){
 if(now<next)return;next=now+1000;
 const wanted=new Map(selectSurveyTiles(pos,isOuter,{look,limit:profile.maxTiles}).map(tile=>[tile.id,tile]));
 desired=wanted;focus={x:pos.x,z:pos.z};
 // An explicit pilot is retained until the player moves out of its vicinity, then continuous tiles take over.
 for(const [id,v] of active){if(!id.startsWith('grid-')&&Math.hypot(pos.x-v.center.x,pos.z-v.center.z)<450)return;}
 // Release distant cells gradually when no replacement is desired. Otherwise swap only on successful preparation.
 if(!desired.size&&!busy){const old=victim();if(old)remove(...old);}
 // Keep a bounded resident set even when retained tiles overlap the next request window.
 while(active.size>profile.maxTiles){const far=[...active].filter(([id])=>!desired.has(id)).sort((a,b)=>Math.hypot(pos.x-b[1].center.x,pos.z-b[1].center.z)-Math.hypot(pos.x-a[1].center.x,pos.z-a[1].center.z))[0];if(!far)break;remove(...far);}
 if(busy||!desired.size)return;
 const missing=[...desired.values()].filter(t=>!active.has(t.id)&&now>=(retry.get(t.id)||0)&&now>=(empty.get(t.id)||0));

 if(missing.length){
 if(active.size>=profile.maxTiles&&!victim())return;
 void load(missing[0]);
 }
 }};
}
