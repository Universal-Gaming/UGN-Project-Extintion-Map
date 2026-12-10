import {tileAt,toLonLat,toWorld} from './nyc-survey.mjs';
// Select real-data tiles near the player AND visible coastline in the direction of travel.
// A tile need not have its center on land: sample a 3x3 grid, including near its edges.
export function tileTouchesLand(tile,isLand){
 const [w,s,e,n]=tile.bounds;
 for(const u of [.06,.5,.94])for(const v of [.06,.5,.94]){
 const p=toWorld(w+(e-w)*u,s+(n-s)*v);
 if(isLand(p.x,p.z))return true;
 }
 return false;
}
export function selectSurveyTiles(pos,isLand,{look=null,limit=9}={}){
 const [lon,lat]=toLonLat(pos.x,pos.z),center=tileAt(lon,lat);
 if(!center)return [];
 const radius=pos.y>65?2:1, candidates=[];
 for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++){
 const tile=tileAt(center.center[0]+dx*.004,center.center[1]+dz*.003);
 if(!tile||!tileTouchesLand(tile,isLand))continue;
 const p=toWorld(...tile.center);
 const distance=Math.hypot(pos.x-p.x,pos.z-p.z);
 // Look-ahead is bounded: nearby tiles always have priority over distant decorative scenery.
 const ahead=look?Math.max(-120,Math.min(120,(p.x-pos.x)*look.x+(p.z-pos.z)*look.z)):0;
 candidates.push({tile,score:distance-ahead*.65});
 }
 return candidates.sort((a,b)=>a.score-b.score||a.tile.id.localeCompare(b.tile.id)).slice(0,limit).map(c=>c.tile);
}
