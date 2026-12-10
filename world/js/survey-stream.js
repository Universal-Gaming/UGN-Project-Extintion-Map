import {PILOTS,toWorld} from './nyc-survey.mjs';
import {buildSurveyPilot} from './survey-pilot.js';
export function createSurveyStream(scene,boroughs,controller,{name,initial,report=()=>{}}){
 const centers=Object.entries(PILOTS).map(([id,p])=>({id,...toWorld(...p.center)}));
 let active=initial?{id:name,value:initial}:null,busy=false,next=0;
 const retry=new Map();
 const distance=(p,c)=>Math.hypot(p.x-c.x,p.z-c.z);
 function remove(){
 if(!active)return;
 const gone=new Set(active.value.colliders),list=controller.colliders;
 for(let i=list.length-1;i>=0;i--)if(gone.has(list[i]))list.splice(i,1);
 controller._colliderCells=null;active.value.dispose();active=null;
 }
 async function load(id){
 busy=true;
 try{const value=await buildSurveyPilot(scene,boroughs,id);
 if(active)remove();
 controller.colliders.push(...value.colliders);controller._colliderCells=null;
 active={id,value};
 report('Survey '+id+' · '+value.data.buildings.length+' buildings · '+value.data.streets.length+' street records · flat-terrain preview');
 }catch(error){retry.set(id,performance.now()+60000);report('Survey temporarily unavailable; original city retained.');console.warn('Survey stream',error);}
 finally{busy=false;}
 }
 return {update(pos,now){
 if(busy||now<next)return;next=now+1000;
 if(active&&distance(pos,active.value.center)>950){remove();report('Survey mode · outside loaded neighborhoods');}
 if(active)return;
 const nearest=centers.map(c=>({...c,d:distance(pos,c)})).sort((a,b)=>a.d-b.d)[0];
 if(nearest.d<500&&now>=(retry.get(nearest.id)||0))void load(nearest.id);
 }};
}
