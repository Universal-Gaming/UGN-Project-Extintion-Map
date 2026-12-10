/* Build 71 passive diagnostics. Does not change the renderer or request a GPU device. */
(()=>{
 'use strict';
 const key='ugn-baseline71-debug:'+location.pathname;
 const start=performance.now(),events=[];
 let previous=null,storage=false,stage='Loading HTML',panel,area,summary,adapter=null,observer;
 try{previous=localStorage.getItem(key);}catch{}
 const clean=v=>String(v??'').replace(/https?:\/\/[^\s"'<>]+/g,u=>{try{const p=new URL(u);return p.origin+p.pathname;}catch{return '[URL]';}}).slice(0,1000);
 const ready=()=>document.documentElement.dataset.ugnWorldReady==='true'||document.getElementById('loading-overlay')?.classList.contains('hidden')===true;
 const report=()=>({build:71,commit:'95436037cf12d5327dd29a950e94295f36bd29e7',browser:navigator.userAgent,webgpu:!!navigator.gpu,secureContext:isSecureContext,viewport:[innerWidth,innerHeight],pixelRatio:devicePixelRatio,stage,ready:ready(),elapsedMs:Math.round(performance.now()-start),adapter,events:events.slice()});
 function save(){if(!storage)return;try{localStorage.setItem(key,JSON.stringify(report()));}catch{}}
 function log(kind,message,detail){events.push({ms:Math.round(performance.now()-start),kind,message:clean(message),...(detail?{detail:clean(detail)}:{})});if(events.length>120)events.shift();save();}
 function refresh(){if(!area)return;const data=report();area.value=JSON.stringify(data,null,2);summary.textContent=stage+' · '+Math.round(data.elapsedMs/1000)+'s · '+(data.ready?'READY':'STARTUP');}
 window.addEventListener('error',e=>log('error',e.message||'Resource failed',e.error?.stack||e.target?.src||e.target?.href),true);
 window.addEventListener('unhandledrejection',e=>log('error','Unhandled promise rejection',e.reason?.stack||e.reason));
 // Observe the existing loading UI only. Do not wrap console, hook renderer, or run a frame loop.
 function mount(){
   if(panel)return;
   const status=document.getElementById('loading-status'),overlay=document.getElementById('loading-overlay');
   function observe(){const next=status?.textContent?.trim()||stage;if(next!==stage){stage=next;log('stage',stage);}if(ready()&&!events.some(e=>e.kind==='ready'))log('ready','Original loading overlay dismissed');}
   observer=new MutationObserver(observe);
   if(status)observer.observe(status,{childList:true,characterData:true,subtree:true});
   if(overlay)observer.observe(overlay,{attributes:true,attributeFilter:['class']});
   observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-ugn-world-ready']});observe();
   const toggle=document.createElement('button');toggle.type='button';toggle.id='ugn-debug-toggle';toggle.textContent='DEBUG';toggle.setAttribute('aria-expanded','false');toggle.style.cssText='position:fixed;left:12px;bottom:12px;z-index:2147483647;background:#171a21;color:#ffce55;border:1px solid #b99843;border-radius:5px;padding:8px 12px;font:700 12px system-ui;pointer-events:auto';document.body.append(toggle);
   panel=document.createElement('section');panel.hidden=true;panel.style.cssText='position:fixed;left:12px;bottom:50px;width:min(620px,calc(100vw - 24px));max-height:80vh;overflow:auto;z-index:2147483647;background:#11161e;color:#e5eaf0;border:1px solid #68768a;border-radius:8px;padding:12px;box-sizing:border-box;font:13px system-ui;pointer-events:auto';document.body.append(panel);
   const title=document.createElement('strong');title.textContent='Project: Extinction — Build #71 diagnostics';panel.append(title);
   summary=document.createElement('p');panel.append(summary);area=document.createElement('textarea');area.readOnly=true;area.setAttribute('aria-label','Diagnostic report');area.style.cssText='width:100%;height:min(40vh,320px);box-sizing:border-box;background:#080c12;color:#e0e6ee;font:11px monospace;padding:8px';panel.append(area);
   function action(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='margin:8px 6px 0 0;padding:8px;background:#263240;color:white;border:1px solid #64748b;border-radius:4px';b.addEventListener('click',fn);panel.append(b);}
   action('Refresh',refresh);
   action('Copy report',async()=>{try{await navigator.clipboard.writeText(area.value);summary.textContent='Report copied';}catch{area.focus();area.select();summary.textContent='Select and copy manually';}});
   action('Download JSON',()=>{const url=URL.createObjectURL(new Blob([area.value],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ugn-build71-debug.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
   action('Previous report',()=>{if(previous){area.value=previous;summary.textContent='Previous saved report';}else summary.textContent='No previous report saved';});
   action('Check GPU adapter',async()=>{try{const a=await navigator.gpu?.requestAdapter();if(!a){adapter={available:false};}else{const limits={};for(const k of ['maxBufferSize','maxStorageBufferBindingSize','maxTextureDimension2D','maxTextureArrayLayers','maxColorAttachments','maxBindGroups'])limits[k]=a.limits[k];adapter={available:true,features:Array.from(a.features),limits};}log('gpu','Adapter check (no GPU device created)');}catch(e){log('error','Adapter check failed',e.message);}refresh();});
   function open(){panel.hidden=false;toggle.setAttribute('aria-expanded','true');storage=true;save();refresh();}
   function close(){panel.hidden=true;toggle.setAttribute('aria-expanded','false');}
   action('Close',close);toggle.onclick=()=>panel.hidden?open():close();
   // Keep player keyboard controls from receiving typing/copy shortcuts in the panel.
   for(const event of ['keydown','keyup','pointerdown','pointerup','wheel'])panel.addEventListener(event,e=>e.stopPropagation());
   if(new URLSearchParams(location.search).has('debug'))open();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
 log('info','Passive debugger initialized');
})();