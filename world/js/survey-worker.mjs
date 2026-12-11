import {loadTile,ownedTileData} from './nyc-survey.mjs';
import {createOfflineTileReader} from './survey-offline.mjs';
const offline=createOfflineTileReader();
self.onmessage=async({data})=>{
 const {id,tile}=data;
 try{
 let raw=null,source='live';
 try{raw=await offline(tile);if(raw)source='offline';}catch(error){if(error.code==='EMPTY_TILE'||error.code==='UNRENDERABLE_TILE')throw error;console.warn('Prebuilt GIS tile unavailable',tile.id,error.message);}
 if(!raw)raw=await loadTile(tile);
 // Preserve source attribution for every rendered tile; the browser preview can
 // distinguish actual prebuilt NYC V2 geometry from live GIS fallback.
 if(source==='offline'&&!raw?.buildings?.length&&!raw?.streets?.length)throw Error('Offline tile has no renderable geography');
 const owned=ownedTileData(raw,tile);
 // Only uncut street lines are required for junction generation; do not clone raw building polygons twice.
 self.postMessage({id,raw:{streets:raw.streets},data:owned,source});
 }catch(error){self.postMessage({id,error:String(error?.message||error),code:error?.code||null});}
};
