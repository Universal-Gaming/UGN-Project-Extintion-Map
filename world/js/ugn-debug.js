/* UGN startup diagnostics. Local only; never transmits data. Loaded before the game module. */
(()=>{
 'use strict';
 const params=new URLSearchParams(location.search);let enabled=params.has('debug')||params.has('diagnostics');
 const key='ugn-debug-last-'+(/\/preview(?:-|\/)/.test(location.pathname)?'preview':'world');
 let previousReport=null;try{previousReport=localStorage.getItem(key);}catch{}
 const started=performance.now(), entries=[],MAX=180;
 let panel,output,summary,lastPersist=0,stage='HTML loaded',deviceInfo=null,release='unknown',gpuErrors=0,lastBeat=performance.now();
 const clean=(v)=>String(v??'').replace(/https?:\/\/[^\s"'<>]+/g,u=>{try{const x=new URL(u);return x.origin+x.pathname;}catch{return '[URL]';}}).slice(0,1000);
 function report(){return {format:'UGN WebGPU diagnostic v3',release,runtimeRevision:document.documentElement.dataset.ugnRuntimeRevision||null,gpuErrors,performance:JSON.parse(document.documentElement.dataset.ugnPerformance||'null'),position:JSON.parse(document.documentElement.dataset.ugnPosition||'null'),wgslStats:JSON.parse(document.documentElement.dataset.ugnWGSLStats||'null'),location:location.pathname,options:{graphics:params.get('graphics')||'default',warmup:params.get('warmup')||'lazy',benchmark:params.get('benchmark')||null,batching:params.get('batching')||'default',shadowcells:params.get('shadowcells')||'default',fresh:params.has('fresh'),survey:params.get('survey')||null},browser:navigator.userAgent,secureContext:isSecureContext,webgpu:!!navigator.gpu,viewport:[innerWidth,innerHeight],pixelRatio:devicePixelRatio,device:deviceInfo,stage,ready:gpuErrors===0&&document.documentElement.dataset.ugnWorldReady==='true',elapsedMs:Math.round(performance.now()-started),events:entries.slice()};}
 function persist(force=false){if(!enabled)return;const now=performance.now();if(!force&&now-lastPersist<750)return;lastPersist=now;try{localStorage.setItem(key,JSON.stringify(report()));}catch{}}
 function log(kind,message,detail){if(kind==='error'&&/GPUValidationError|GPU uncaptured error|render pipeline creation failed|shader validation error|WebGPU Device Lost/i.test(String(message)))gpuErrors++;entries.push({ms:Math.round(performance.now()-started),kind,message:clean(message),...(detail===undefined?{}:{detail:clean(detail)})});if(entries.length>MAX)entries.shift();persist(kind==='stage'||kind==='error'||kind==='gpu');if(output&&!panel.hidden)refresh();}
 function refresh(){if(!output)return;const r=report();summary.textContent='Stage: '+stage+' · '+Math.round(r.elapsedMs/1000)+'s · '+(r.ready?'READY':r.gpuErrors?'GPU ERRORS':'STARTUP');output.value=JSON.stringify(r,null,2);}
 function mount(){if(panel||!document.body)return;const button=document.createElement('button');button.type='button';button.textContent='DEBUG';button.id='ugn-debug-toggle';button.style.cssText='position:fixed;left:12px;top:12px;z-index:2147483647;background:#171a21;color:#ffce55;border:1px solid #b99843;border-radius:5px;padding:8px 12px;font:700 12px system-ui;pointer-events:auto';document.body.append(button);
 if(params.get('benchmark')==='midtown'){
 const notice=document.createElement('aside');notice.setAttribute('role','status');notice.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;max-width:min(340px,calc(100vw - 110px));background:#11161ef5;color:#fff;border:1px solid #b99843;border-radius:6px;padding:10px;font:13px system-ui;pointer-events:auto';
 const label=document.createElement('strong');label.textContent='FIXED CAMERA BENCHMARK';notice.append(label);
 const message=document.createElement('p');message.textContent='Movement is locked for performance measurement.';message.style.margin='6px 0';notice.append(message);
 const exit=document.createElement('button');exit.type='button';exit.textContent='Exit benchmark · Play normally';exit.style.cssText='background:#263240;color:white;border:1px solid #64748b;border-radius:4px;padding:8px;cursor:pointer';exit.onclick=()=>{const url=new URL(location.href);url.searchParams.delete('benchmark');location.assign(url.href);};notice.append(exit);document.body.append(notice);
 }
 panel=document.createElement('section');panel.hidden=!params.has('debug');panel.style.cssText='position:fixed;left:12px;top:50px;width:min(640px,calc(100vw - 24px));max-height:85vh;overflow:auto;z-index:2147483647;background:#11161ef5;color:#e5eaf0;border:1px solid #68768a;border-radius:8px;padding:12px;box-sizing:border-box;font:13px system-ui;pointer-events:auto';
 const title=document.createElement('strong');title.textContent='Project: Extinction — startup diagnostics';panel.append(title);
 summary=document.createElement('p');panel.append(summary);output=document.createElement('textarea');output.readOnly=true;output.setAttribute('aria-label','Diagnostic report');output.style.cssText='width:100%;height: min(42vh,350px);box-sizing:border-box;background:#080c12;color:#e0e6ee;font:11px monospace;border:1px solid #536173;padding:8px';panel.append(output);
 function action(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='margin:8px 6px 0 0;padding:8px;background:#263240;color:white;border:1px solid #64748b;border-radius:4px';b.addEventListener('click',fn);panel.append(b);}
 action('Copy report',async()=>{refresh();try{await navigator.clipboard.writeText(output.value);summary.textContent='Report copied. Paste it into ChatGPT.';}catch{output.focus();output.select();summary.textContent='Select and copy the report manually.';}});
 action('Download JSON',()=>{refresh();const u=URL.createObjectURL(new Blob([output.value],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='ugn-webgpu-debug.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);});
 action('Previous saved report',()=>{try{const previous=previousReport;if(previous){output.value=previous;output.focus();output.select();}}catch{}});
 action('Close',()=>{panel.hidden=true;});document.body.append(panel);
 button.onclick=()=>{panel.hidden=!panel.hidden;if(!panel.hidden){enabled=true;persist(true);refresh();}};refresh();
 }
 window.UGNDebug={stage(name,message){stage=clean(name+': '+message);log('stage',stage);},log,device(device){if(!device)return;const limits={};for(const k of ['maxBufferSize','maxStorageBufferBindingSize','maxTextureDimension2D','maxTextureArrayLayers','maxColorAttachments','maxColorAttachmentBytesPerSample','maxBindGroups','maxStorageBuffersPerShaderStage']){if(Number.isFinite(device.limits?.[k]))limits[k]=device.limits[k];}deviceInfo={limits,features:Array.from(device.features||[]),core:device.features?.has('core-features-and-limits')??null};log('gpu','Actual WebGPU device created',JSON.stringify(deviceInfo));device.lost.then(x=>log('gpu','Device lost: '+x.reason,x.message));device.addEventListener?.('uncapturederror',e=>log('error','GPU uncaptured error',e.error?.message));}};
 window.addEventListener('error',e=>log('error',e.message||('Resource failed: '+(e.target?.src||e.target?.href||'unknown')),e.error?.stack),true);
 window.addEventListener('unhandledrejection',e=>log('error','Unhandled promise rejection',e.reason?.stack||e.reason));
 for(const level of ['warn','error']){const original=console[level];console[level]=function(...args){try{log(level,args.map(v=>v?.stack||v?.message||String(v)).join(' '));}catch{}return original.apply(console,args);};}
 document.addEventListener('DOMContentLoaded',mount,{once:true});if(document.body)mount();
 fetch('./release.txt',{cache:'no-store'}).then(r=>r.ok?r.text():null).then(t=>{if(t){release=t.trim();log('info','Release '+release);}}).catch(()=>{});
 // Report heartbeat gaps after the main thread becomes responsive again.
 setInterval(()=>{const now=performance.now();if(now-lastBeat>4000)log('warn','Main-thread heartbeat delayed',Math.round(now-lastBeat)+'ms');lastBeat=now;if(panel&&!panel.hidden)refresh();},1000);
 log('info','Diagnostics installed before game startup');
})();
