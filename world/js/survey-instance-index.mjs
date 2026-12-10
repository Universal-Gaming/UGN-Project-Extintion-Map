// Index original static placeholder instances once, with bounded main-thread slices.
export async function buildInstanceTileIndex(meshes,owner,{clock=()=>performance.now(),yieldTask=()=>new Promise(r=>setTimeout(r,0)),sliceMs=4}={}){
 const result=new Map();let start=clock();
 for(const mesh of meshes){
 const a=mesh.instanceMatrix.array;
 for(let i=0;i<mesh.count;i++){
 const id=owner(a[i*16+12],a[i*16+14]);
 if(id){let list=result.get(id);if(!list)result.set(id,list=[]);list.push([mesh,i]);}
 if((i&127)===127&&clock()-start>=sliceMs){await yieldTask();start=clock();}
 }
 }
 return result;
}
