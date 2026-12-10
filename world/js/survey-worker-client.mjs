let worker=null,serial=0;
export function prepareTile(tile){
 if(typeof Worker==='undefined')return Promise.reject(Error('Geographic worker unsupported'));
 if(!worker)worker=new Worker(new URL('./survey-worker.mjs',import.meta.url),{type:'module'});
 const w=worker,id=++serial;
 return new Promise((resolve,reject)=>{
 const cleanup=()=>{clearTimeout(timer);w.removeEventListener('message',onMessage);w.removeEventListener('error',onError);};
 const fail=error=>{cleanup();w.terminate();if(worker===w)worker=null;reject(error);};
 const onMessage=e=>{if(e.data.id!==id)return;cleanup();if(e.data.error){const error=Error(e.data.error);error.code=e.data.code;reject(error);}else resolve(e.data);};
 const onError=e=>fail(Error(e.message||'Survey worker failed'));
 const timer=setTimeout(()=>fail(Error('Survey preparation timed out')),90000);
 w.addEventListener('message',onMessage);w.addEventListener('error',onError);w.postMessage({id,tile});
 });
}
export function stopSurveyWorker(){worker?.terminate();worker=null;}
