import {loadTile,ownedTileData} from './nyc-survey.mjs';
self.onmessage=async({data})=>{
 const {id,tile}=data;
 try{const raw=await loadTile(tile);self.postMessage({id,raw,data:ownedTileData(raw,tile)});}
 catch(error){self.postMessage({id,error:String(error?.message||error)});}
};
