import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, positionView, metalness, roughness, specularColorBlended, vec2, smoothstep } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js';
import { createPostProcessing } from './post-processing.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { getLocationLabel, isTypingInField, ROADS, NYC_LANDMARKS, TELEPORT_LOCATIONS } from './city-config.js';
import { buildCityGrid } from './city-grid.js';
import { buildBoroughs } from './boroughs.js';
import { buildLandmarks } from './landmarks.js';
import { buildCityBlocks } from './buildings.js';
import { buildStreetDetails } from './street-details.js';
import { createTrafficSystem, createHighwayTraffic } from './traffic.js';
import { buildRoadPaint } from './road-paint.js';
import { ThirdPersonControllerManager } from './controllers.js';
import { TouchControls } from './touch-controls.js';
import { GamepadControls } from './gamepad-controls.js';
import { CameraSystem, CAMERA_PRESETS } from './cameras.js';
import { LightingSystem } from './lighting.js';
import { NYCMapSystem } from './nyc-map.js';
import { setupSceneCulling, updateSceneCulling } from './scene-culling.js';
import { CityAudioSystem } from './audio-system.js';
import {deviceProfile,FrameGate,nextScale} from './ugn-gpu-budget.mjs';
import {installConcreteWGSLFloats} from './ugn-wgsl-floats.mjs';
import {FrameMetrics,rendererCounters} from './ugn-frame-metrics.mjs';
import {renderExperiment} from './ugn-render-experiment.mjs';

// Application setup, shader warm-up and frame loop.

function showStartupFailure(message) {
  const overlay=document.getElementById('loading-overlay');
  const status=document.getElementById('loading-status');
  const fill=document.getElementById('loading-progress');
  document.documentElement.dataset.ugnWorldReady='false';
  document.documentElement.dataset.ugnStartupFailure=message;
  overlay?.classList.remove('hidden');
  if(fill){fill.style.animation='none';fill.style.transition='none';}
  if(status){
    status.replaceChildren(document.createTextNode(message+' '));
    const url=new URL(location.href);url.searchParams.set('graphics','low');
    const retry=document.createElement('a');retry.href=url.href;
    retry.textContent='Restart with reduced graphics';retry.style.cssText='color:#ffb6a8;text-decoration:underline;pointer-events:auto';
    status.append(retry);
  }
}

async function initApp() {
  const runtimeRevision='__UGN_PREVIEW_REVISION__';
  document.documentElement.dataset.ugnRuntimeRevision=runtimeRevision;
  window.UGNDebug?.log('info','Executing runtime '+runtimeRevision);
  const debugParams=new URLSearchParams(location.search);
  const experiment=renderExperiment(debugParams);
  const diagnosticsEnabled=debugParams.has('diagnostics')||debugParams.has('debug')||!!experiment.benchmark;
  let reducedGraphics=new URLSearchParams(location.search).get('graphics')!=='high';
  const container = document.getElementById('canvas-container');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const loadingFill = document.getElementById('loading-progress');

  // One progress bar for the whole start-up. Each stage fills a share of it sized after its typical duration (the
  // "[init]" timings logged below, on an M1 MacBook Air; `data` is fetching the code and data before this runs, which
  // the stylesheet animates). The fill glides through a stage as a compositor transition, so it keeps moving while the
  // stage's synchronous work blocks the main thread, at the pace the earlier stages ran at on this machine.
  const STAGE_MS = {
    data: 1800, renderer: 50, lighting: 60, cityGrid: 1800, boroughs: 560, landmarks: 200, blocks: 2100,
    streetDetails: 2200, traffic: 860, roadPaint: 170, controllers: 50, culling: 730, ui: 50, postFX: 60,
    compile: 3900, warmup: 1950, gpu: 300
  };
  const stageNames = Object.keys(STAGE_MS);
  const totalStageMs = stageNames.reduce((sum, name) => sum + STAGE_MS[name], 0);
  const loadingStartedAt = performance.now();
  let loadingStage = { from: 0, to: STAGE_MS.data / totalStageMs };

  const setLoadingProgress = (p, seconds = 0.3) => {
    if (!loadingFill) return;
    loadingFill.style.animation = 'none';
    loadingFill.style.transition = `transform ${seconds}s ${seconds > 0.3 ? 'linear' : 'ease'}`;
    loadingFill.style.transform = `scaleX(${Math.min(1, Math.max(0, p))})`;
  };
  // Progress through the current stage, for stages that can measure it
  const setStageProgress = (f) => setLoadingProgress(loadingStage.from + (loadingStage.to - loadingStage.from) * f);

  function beginLoadingStage(message, name, glide = true) {
    if (loadingStatus) loadingStatus.textContent = message;
    const index = stageNames.indexOf(name);
    const before = stageNames.slice(0, index).reduce((sum, n) => sum + STAGE_MS[n], 0);
    loadingStage = { from: before / totalStageMs, to: (before + STAGE_MS[name]) / totalStageMs };
    if (!glide) return setLoadingProgress(loadingStage.from);
    const ranMs = before - STAGE_MS.data;
    const pace = ranMs >= 1000 ? Math.min(4, Math.max(0.5, (performance.now() - loadingStartedAt) / ranMs)) : 1;
    setLoadingProgress(loadingStage.to, (STAGE_MS[name] * pace) / 1000);
  }

  async function showLoadingStage(message, name, glide) {
    beginLoadingStage(message, name, glide);
    if (document.hidden) return;
    // Let the label paint before synchronous work. The timeout also lets hidden tabs keep loading.
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 100);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        setTimeout(resolve, 0);
      });
    });
  }

  await showLoadingStage('Initializing graphics...', 'renderer');

  // 1. Initialize Three.js WebGPURenderer with 32-bit float reversedDepthBuffer.
  // Firefox WebGL2 incurs a heavy renderbufferStorageMultisample + blitFramebuffer stall
  // on multisampled floating-point MRT post-processing render targets, so disable MSAA on Firefox.
  const isFirefox = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
  const renderer = new THREE.WebGPURenderer({
    antialias: !isFirefox && !reducedGraphics,
    powerPreference: 'high-performance',
    reversedDepthBuffer: true
  });
  renderer.setPixelRatio(reducedGraphics ? 0.65 : 1.0);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !reducedGraphics;
  container.appendChild(renderer.domElement);

  // Start-up phase timings (logged once as "[init] ...") to keep load-time regressions traceable
  let initTimings = [];
  let initMark = performance.now();
  const markInit = (label) => {
    const now = performance.now();
    initTimings.push(`${label} ${Math.round(now - initMark)}ms`);
    initMark = now;
  };

  await renderer.init();
  // WebGPU only: on the WebGL2 fallback the city runs at a fraction of the frame rate and its people, whose poses are
  // read from a storage buffer, are not drawn
  if (!renderer.backend.isWebGPUBackend) {
    renderer.dispose();
    renderer.domElement.remove();
    if (loadingFill) loadingFill.parentElement.style.visibility = 'hidden';
    if (loadingStatus) loadingStatus.textContent = 'Project: Extinction needs WebGPU, which this browser does not have. Try a recent Chrome, Edge or Safari.';
    return;
  }
  // Preserve the material graph and renderer. Only make requested f32 constants concrete.
  const wgslStats={builders:0,literals:0};
  const wgslInstalled=installConcreteWGSLFloats(renderer.backend,wgslStats);
  window.UGNDebug?.log('info','Concrete WGSL float workaround installed: '+wgslInstalled);
  const profile=deviceProfile(renderer.backend.device);
  if(!profile.core){reducedGraphics=true;renderer.shadowMap.enabled=false;}
  // Local-light clustering is a workload bound, independent of shadows and postprocessing.
  // The reduced path must not expand every street/store light into each material shader.
  renderer.lighting=new ClusteredLighting(256,32,28,48);
  if(diagnosticsEnabled)document.documentElement.dataset.ugnLighting='clustered';
  let renderScale=reducedGraphics ? .65 : 1;
  renderer.setPixelRatio(renderScale);
  const frameGate=new FrameGate(profile.maxFrames);
  if(diagnosticsEnabled)document.documentElement.dataset.ugnGpuProfile=JSON.stringify(profile);
  console.info('UGN WebGPU profile',profile);
  let gpuLost=false,firstGPUError=null;
  renderer.backend.device.addEventListener('uncapturederror',event=>{
    firstGPUError ||= event.error?.message || 'Uncaptured WebGPU error';
    // An invalid submission can resolve a queue fence. Never label it successful.
    if(document.documentElement.dataset.ugnWorldReady==='true'){
      gpuLost=true;renderer.setAnimationLoop(null);
      showStartupFailure('WebGPU validation failed during gameplay. See DEBUG report.');
    }
  });
  renderer.backend.device?.lost.then(info=>{
    gpuLost=true;
    renderer.setAnimationLoop(null);
    showStartupFailure('Graphics device lost. Restart with reduced graphics.');
    // Reload creates a new device and reconstructs all resources; one automatic attempt per tab.
    if(info.reason!=='destroyed')try{const key='ugn-webgpu-recovery-attempt';if(!sessionStorage.getItem(key)){sessionStorage.setItem(key,'1');const url=new URL(location.href);url.searchParams.set('graphics','low');url.searchParams.set('recovered','1');setTimeout(()=>location.replace(url.href),750);}}catch{}
    console.error('UGN graphics device lost',info.message);
  });
  markInit('renderer');

  // 2. Scene, atmosphere and lighting
  await showLoadingStage('Creating sky and environment lighting...', 'lighting');
  const scene = new THREE.Scene();
  const lightingSystem = new LightingSystem(scene, renderer);
  markInit('lighting');

  // 3. Build Manhattan Geography, Iconic Landmarks, Blocks, Street Details & Traffic
  await showLoadingStage('Building streets, parks and waterfronts...', 'cityGrid');
  const cityGrid = buildCityGrid(scene);
  markInit('cityGrid');
  await showLoadingStage('Building bridges and surrounding boroughs...', 'boroughs');
  const boroughs = buildBoroughs(scene, { sidewalks: cityGrid.sidewalks });
  markInit('boroughs');
  await showLoadingStage('Building landmarks...', 'landmarks');
  const { colliders: landmarkColliders } = buildLandmarks(scene);
  markInit('landmarks');
  await showLoadingStage('Generating building footprints and facades...', 'blocks');
  const cityBlocks = buildCityBlocks(scene, landmarkColliders);
  markInit('blocks');
  // Optional GIS downloads must never hold the first playable frame.
  let terrainSettled=false;
  const requestedPilot=new URLSearchParams(location.search).get('survey');
  const {PILOTS,toWorld:surveyToWorld}=await import('./nyc-survey.mjs');
  const pilot=Object.hasOwn(PILOTS,requestedPilot)?PILOTS[requestedPilot]:null;
  let surveyBadge=null;
  if(pilot){
    surveyBadge=document.createElement('div');
    surveyBadge.style.cssText='position:fixed;bottom:12px;left:12px;z-index:10000;background:#111c;color:#fff;padding:8px 12px;max-width:280px;font:12px system-ui;pointer-events:none';
    surveyBadge.setAttribute('role','status');
    surveyBadge.textContent='Survey tiles load after the first frame';
    document.body.append(surveyBadge);
  }
  async function startSurveyTerrain(){
    try{
      const {loadTerrain}=await import('./nyc-terrain.mjs');
      boroughs.surveyTerrain=await loadTerrain((url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(25000)}));
      document.documentElement.dataset.ugnTerrainReady='true';
      console.info('Verified DEM loaded',boroughs.surveyTerrain.meta.source);
    }catch(error){console.warn('Survey terrain unavailable; original terrain retained',error.message);}
    finally{terrainSettled=true;}
  }
  const allColliders = [...landmarkColliders, ...cityBlocks.colliders, ...boroughs.colliders, ...(cityGrid.colliders || [])];

  await showLoadingStage('Placing trees, streetlights and street furniture...', 'streetDetails');
  const streetDetails = buildStreetDetails(scene, allColliders);
  markInit('streetDetails');
  await showLoadingStage('Creating traffic and pedestrian routes...', 'traffic');
  // Buildings turned along non-grid streets have oriented colliders whose world bounds reach past their lots: they stay
  // inside the property line anyway, so the road network (lanes & sidewalks) doesn't need them.
  // Elevated building sections that clear even a bus don't obstruct ground traffic.
  const trafficSystem = createTrafficSystem(scene, cityGrid.sidewalks, [
    ...cityGrid.footprints,
    ...streetDetails.footprints,
    ...allColliders.filter((c) => !c.obb && (c.minY ?? 0) < 3.5)
  ], streetDetails.signalIntersections);
  markInit('traffic');
  const highwayTraffic = createHighwayTraffic(scene, cityGrid.highwayLanes);
  await showLoadingStage('Adding road markings...', 'roadPaint');
  buildRoadPaint(scene, trafficSystem.network, cityGrid.roadPaint);
  markInit('roadPaint');

  // 4. Initialize Third-Person Controllers (Person, Car, Cyclist, Helicopter) & Multi-Camera System
  await showLoadingStage('Preparing player, vehicles and controls...', 'controllers');
  const controllerManager = new ThirdPersonControllerManager(scene, allColliders);
  const corners=[[-74.27,40.49],[-74.27,40.92],[-73.69,40.49],[-73.69,40.92]].map(p=>surveyToWorld(...p));
  controllerManager.citywideBounds={minX:Math.min(...corners.map(p=>p.x)),maxX:Math.max(...corners.map(p=>p.x)),minZ:Math.min(...corners.map(p=>p.z)),maxZ:Math.max(...corners.map(p=>p.z))};
  controllerManager.citywideBridgeGround=boroughs.bridgeGroundAt;
  controllerManager.citywideLand=(x,z)=>{const land=boroughs.landAt(x,z);return !!land&&!land.filler&&['brooklyn','queens','bronx','si','upper'].includes(land.borough);};
  // People knocked down land on the same ground as the player and bounce off the same buildings & street furniture
  trafficSystem.setWorld({
    ground: (x, z) => controllerManager.getGroundHeight(x, z, 'person'),
    colliders: (x, z, r) => controllerManager.nearColliders(x, z, r),
    contact: (c, x, y, z, r, out) => controllerManager.sphereContact(c, x, y, z, r, out)
  });
  // Reuse teleport placement so saved players return at rest, close to their last positions.
  try {
    const saved = experiment.benchmark?null:JSON.parse(localStorage.getItem('nyc-player-state'));
    if (saved?.version === 1) {
      for (const mode of Object.keys(controllerManager.entities)) {
        const p = saved.entities?.[mode];
        if (!p || ![p.x, p.y, p.z, p.heading].every(Number.isFinite)) continue;
        controllerManager.setMode(mode);
        controllerManager.teleportActiveTo(p.x, p.z, p.heading, p.y);
      }
      controllerManager.setMode(Object.hasOwn(controllerManager.entities, saved.activeMode) ? saved.activeMode : 'car');
    }
  } catch { /* Missing or unavailable storage does not prevent playing. */ }

  if(experiment.benchmark){controllerManager.setMode('person');controllerManager.teleportActiveTo(-15.02,182.15,Math.PI);}
  else if(pilot){const center=surveyToWorld(...pilot.center);controllerManager.setMode('helicopter');controllerManager.teleportActiveTo(center.x,center.z,0,250);}

  // Stream nearby surveyed outer borough geometry in the default game as well as explicit pilot modes.
  // Keep the detailed Manhattan engine intact.
  let surveyStream = null;
  {
    const {createSurveyStream} = await import('./survey-stream.js');
    surveyStream = createSurveyStream(scene, boroughs, controllerManager, {
      name: requestedPilot, initial: null, profile,
      report: message => { if (surveyBadge) surveyBadge.textContent = message; }
    });
  }

  controllerManager.citywideTerrainGround=(x,z)=>surveyStream?.groundAt(x,z)??null;

  function savePlayerState() {
    if(experiment.benchmark)return;
    try {
      const entities = Object.fromEntries(Object.entries(controllerManager.entities).map(([mode, entity]) => [mode, {
        x: entity.position.x, y: entity.position.y, z: entity.position.z, heading: entity.heading
      }]));
      localStorage.setItem('nyc-player-state', JSON.stringify({ version: 1, activeMode: controllerManager.activeMode, entities }));
    } catch { /* Storage may be disabled or full. */ }
  }

  const cameraSystem = new CameraSystem(renderer.domElement, controllerManager);
  const touchControls = new TouchControls(controllerManager);
  const soundButton = document.getElementById('btn-sound');
  const audioSystem = new CityAudioSystem({ controllerManager, trafficSystem, highwayTraffic, streetDetails }, {
    onStateChange: updateSoundButton
  });
  function updateSoundButton() {
    if (!soundButton) return;
    soundButton.disabled = !audioSystem.supported;
    soundButton.setAttribute('aria-pressed', String(audioSystem.enabled));
    soundButton.setAttribute('aria-label', audioSystem.enabled ? 'Mute sound' : 'Enable sound');
    soundButton.title = audioSystem.supported ? `${audioSystem.enabled ? 'Mute' : 'Enable'} sound [N]` : 'Web Audio is unavailable';
    soundButton.querySelector('use').setAttribute('href', audioSystem.enabled ? '#i-sound' : '#i-sound-off');
  }
  soundButton?.addEventListener('click', () => audioSystem.setEnabled(!audioSystem.enabled));
  updateSoundButton();
  // pagehide also covers navigation away on mobile; preserve the context across back-forward cache restores.
  window.addEventListener('pagehide', (event) => {
    savePlayerState();
    if (!event.persisted) audioSystem.dispose();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePlayerState(); });
  markInit('controllers');

  // Island-wide static geometry: chunk & distance-cull the small props, shadow stand-ins for the big casters
  // (scene-culling.js)
  await showLoadingStage('Preparing scene visibility and shadows...', 'culling');
  const cullingRoots = ['ManhattanCityGrid', 'ManhattanCityBlocks', 'ManhattanStreetDetails', 'ManhattanLandmarks', 'Boroughs', 'RoadMarkings']
    .map((name) => scene.getObjectByName(name))
    .filter(Boolean);
  setupSceneCulling(scene, cullingRoots, reducedGraphics ? null : lightingSystem.sunLight.shadow,experiment);

  // Initialize static world matrices once, including the chunks and shadow proxies created above.
  // Crowd, tree and building-detail animation changes instance/pose buffers, not Object3D transforms.
  const dynamicRoots = [
    trafficSystem.group,
    highwayTraffic.group,
    scene.getObjectByName('StoreClusteredLights'),
    scene.getObjectByName('StreetClusteredLights'),
    ...Object.values(controllerManager.entities).map((entity) => entity.mesh),
    controllerManager.entities.cyclist.helmet
  ];
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;
  markInit('culling');

  // 5. TSL RenderPipeline with FSR 1 upscaling, Screen Space Reflections (SSRNode), Bloom & Filmic Toning
  //    SSR traces the glossy surfaces with metalness (the ones the materials make mirror their surroundings) and fades
  //    out with distance, so it spends its rays on visible reflections.
  await showLoadingStage('Setting up visual effects, map and interface...', 'ui');
  let scenePass,sceneMRT,renderPipeline;
  let colorGrade={applyPreset(){},transitionTo(){},update(){}};
  if(reducedGraphics){
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderPipeline={render(){renderer.render(scene,cameraSystem.camera);}};
  }else{
  scenePass = pass(scene, cameraSystem.camera);
  // The multisampled colour attachments (output, normal, ssrRough, specular) only need resolving, never storing:
  // discarding them spares the GPU writing 4 x 4 samples per pixel to memory every frame (transient, memoryless
  // attachments where the browser supports them). The multisampled depth stays stored: SSR reads it.
  scenePass.renderTarget.storeMultisampledColorBuffer = false;
  const ssrFade = smoothstep(360.0, 180.0, positionView.z.negate());
  const maxSSRRoughness = 0.75;
  sceneMRT = mrt({
    output: output,
    normal: normalView,
    // Where SSR reflects (fading out with distance) and the roughness that blurs it
    ssrRough: vec2(metalness.greaterThan(0).and(roughness.lessThan(maxSSRRoughness)).select(ssrFade, 0), roughness),
    // The material's reflectance at normal incidence (F0): SSR weights its reflections with the same specular albedo
    // the material gives its environment reflection (tinted on metals, rising to a mirror at grazing angles)
    specular: specularColorBlended
  });
  // Transparent decals blend into these by their alpha, so the surface underneath keeps its own
  sceneMRT.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
  sceneMRT.setBlendMode('ssrRough', new THREE.BlendMode(THREE.MaterialBlending));
  sceneMRT.setBlendMode('specular', new THREE.BlendMode(THREE.MaterialBlending));
  scenePass.setMRT(sceneMRT);
  // 8 bits are plenty for these, which keeps the attachments at 24 bytes a sample
  scenePass.getTexture('ssrRough').type = THREE.UnsignedByteType;
  scenePass.getTexture('specular').type = THREE.UnsignedByteType;
  // The scene renders at 3/4 of the resolution (with MSAA) and FidelityFX Super Resolution 1 reconstructs the full
  // resolution, which cuts the GPU frame time by about a third.
  const RENDER_SCALE = 0.75;
  scenePass.setResolutionScale(RENDER_SCALE);

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassDepth = scenePass.getTextureNode('depth');
  const scenePassNormal = scenePass.getTextureNode('normal');
  const scenePassSSRRough = scenePass.getTextureNode('ssrRough');

  const ssrPass = ssr(scenePassColor, scenePassDepth, scenePassNormal, {
    metalnessNode: scenePassSSRRough.r, // only skips the pixels SSR doesn't reflect on, since F0 comes from specularNode
    roughnessNode: scenePassSSRRough.g,
    specularNode: scenePass.getTextureNode('specular'),
    camera: cameraSystem.camera
  });
  // Reflections at the scene's own resolution, which keeps them sharp (about 3 ms more than half of it on an M1)
  ssrPass.resolutionScale = RENDER_SCALE;
  ssrPass.blurQuality = 1;
  ssrPass.maxDistance.value = 42;
  ssrPass.thickness.value = 0.85;
  // Fewer coarse steps, then refine detected hits to keep reflection edges precise.
  ssrPass.quality.value = 0.25;
  ssrPass.binaryRefine = true;
  ssrPass.intensity.value = 0.50;
  ssrPass.screenEdgeFadeBlack = true;

  // Roughness mip blur must not spread reflections back onto matte or nonreflective surfaces; distant ones fade out.
  const reflectionMask = scenePassSSRRough.r.mul(smoothstep(maxSSRRoughness, 0.55, scenePassSSRRough.g));
  const reflections = ssrPass.mul(reflectionMask);

  // Ground Truth Ambient Occlusion from the same depth and normals: contact shading under cars and people and along
  // the foot of every wall. Without a depth pre-pass it can only darken the lit image, so it stays short-range.
  const aoPass = ao(scenePassDepth, scenePassNormal, cameraSystem.camera);
  aoPass.resolutionScale = 0.5 * RENDER_SCALE; // half of the scene's resolution: no sharper at more, and the cost doubles
  aoPass.radius.value = 2.0;
  // Edge-aware filter for GTAO's per-pixel noise pattern (no TRAA to resolve it over time)
  const occlusion = denoise(aoPass.getTextureNode(), { depth: scenePassDepth, normal: scenePassNormal, camera: cameraSystem.camera });
  const sceneColor = fsr1(scenePassColor).getTextureNode();
  colorGrade = createPostProcessing(renderer, sceneColor, reflections, occlusion.r);
  renderPipeline = new THREE.RenderPipeline(renderer, colorGrade.outputNode);
  }

  // 6. Wire UI Controls (Strictly using safe DOM APIs: textContent, classList, addEventListener)
  const modeButtons = document.querySelectorAll('[data-mode]');
  const cameraButtons = document.querySelectorAll('[data-camera]');
  const timeButtons = document.querySelectorAll('[data-time]');
  const teleportButtons = document.querySelectorAll('[data-teleport]');
  const hudToggleBtn = document.getElementById('btn-toggle-hud');
  const modeSwitch = document.getElementById('mode-switch');
  touchControls.onAvailabilityChange = placeModeIndicator;

  const elFps = document.getElementById('hud-fps');
  const elMode = document.getElementById('hud-active-mode');
  const elCamera = document.getElementById('hud-active-camera');
  const elSpeed = document.getElementById('hud-speed');
  const elSpeedMeter = document.getElementById('hud-speed-meter');
  const elAltitude = document.getElementById('hud-altitude');
  const elLocation = document.getElementById('hud-location');
  const elControlsHint = document.getElementById('hud-controls-hint');
  const gamepadControls = new GamepadControls(controllerManager, cameraSystem, {
    onCycleMode: (step) => {
      const modes = ['person', 'car', 'cyclist', 'helicopter'];
      selectMode(modes[(modes.indexOf(controllerManager.activeMode) + step + modes.length) % modes.length]);
    },
    onCycleCamera: cycleCamera,
    onToggleMap: () => mapSystem.toggleFullMap(!mapSystem.isFullMapOpen),
    onCloseMap: () => mapSystem.toggleFullMap(false)
  });

  // Keyboard guide for each mode: [keys, action]
  const controlHints = {
    person: [[['W', 'S'], 'Walk / Run'], [['A', 'D'], 'Turn'], [['Space'], 'Jump'], [['Drag'], 'Orbit']],
    car: [[['W', 'S'], 'Drive / Reverse'], [['A', 'D'], 'Steer'], [['B'], 'Horn'], [['Drag'], 'Orbit']],
    cyclist: [[['W', 'S'], 'Pedal / Brake'], [['Space'], 'Brake'], [['A', 'D'], 'Lean & Turn'], [['Drag'], 'Orbit']],
    helicopter: [[['W', 'S'], 'Pitch'], [['A', 'D'], 'Yaw'], [['Space', 'E'], 'Ascend'], [['Q', 'C'], 'Descend']]
  };
  // Top speeds in mph (controllers.js caps them at 8.2, 36, 19 & 52 m/s): full scale of the speed meter
  const topSpeedMph = { person: 18, car: 81, cyclist: 43, helicopter: 116 };

  function renderControlHints(mode) {
    if (!elControlsHint) return;
    const items = (controlHints[mode] || []).map(([keys, action]) => {
      const item = document.createElement('span');
      item.className = 'hint';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        item.appendChild(kbd);
      }
      const label = document.createElement('span');
      label.className = 'hint-label';
      label.textContent = action;
      item.appendChild(label);
      return item;
    });
    elControlsHint.replaceChildren(...items);
  }

  // The taxi-yellow pill under the selected mode glides from button to button
  function placeModeIndicator() {
    const active = modeSwitch ? modeSwitch.querySelector('.mode-btn.active') : null;
    if (!active) return;
    modeSwitch.style.setProperty('--ind-x', `${active.offsetLeft}px`);
    modeSwitch.style.setProperty('--ind-w', `${active.offsetWidth}px`);
  }

  function selectMode(mode) {
    if(experiment.benchmark&&mode!=='person')return;
    controllerManager.setMode(mode);
    touchControls.setMode(controllerManager.activeMode);
    gamepadControls.reset();
    modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === mode);
    });
    document.body.dataset.mode = mode;
    placeModeIndicator();
    const ent = controllerManager.getActiveEntity();
    if (elMode) elMode.textContent = ent.label;
    renderControlHints(mode);

    // If currently on a static scenic camera, switch to 3rd-Person Chase so user sees their selected character/vehicle
    const currentCam = cameraSystem.getActivePreset();
    if (currentCam.category !== 'follow') {
      selectCamera('chase', false);
    }
  }

  function selectCamera(camId, snap = false) {
    if(experiment.benchmark&&camId!=='chase')return;
    cameraSystem.setCameraPreset(camId, snap);
    cameraButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-camera') === camId);
    });
    const preset = cameraSystem.getActivePreset();
    if (elCamera) elCamera.textContent = preset.name;
  }

  // Steps through CAMERA_PRESETS (V / Shift+V, and the arrows either side of the camera name)
  function cycleCamera(step) {
    const n = CAMERA_PRESETS.length;
    const idx = CAMERA_PRESETS.findIndex((p) => p.id === cameraSystem.activePresetId);
    selectCamera(CAMERA_PRESETS[(idx + step + n) % n].id, true);
  }

  // Changes of time of day blend over a couple of seconds (`instant` for the first one)
  const TIME_TRANSITION = 2;
  function selectTime(timeId, instant = false) {
    if (instant) {
      lightingSystem.applyPreset(timeId);
      colorGrade.applyPreset(lightingSystem.activePresetId === 'extinction' ? 'golden' : lightingSystem.activePresetId);
    } else if (timeId !== lightingSystem.activePresetId) {
      lightingSystem.transitionTo(timeId, TIME_TRANSITION);
      colorGrade.transitionTo(lightingSystem.activePresetId === 'extinction' ? 'golden' : lightingSystem.activePresetId, TIME_TRANSITION);
    }
    timeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-time') === timeId);
    });
  }

  // Popovers (native [popover]: light dismiss & Esc for free) open against the control that toggles them: data-anchor
  // names the element they sit above / below, data-align the one whose right edge they line up with
  const popovers = document.querySelectorAll('.popover[popover]');
  const supportsPopover = typeof HTMLElement.prototype.togglePopover === 'function';
  function closePopovers() {
    if (!supportsPopover) return;
    popovers.forEach((pop) => {
      if (pop.matches(':popover-open')) pop.hidePopover();
    });
  }
  popovers.forEach((pop) => {
    const invoker = document.querySelector(`[popovertarget="${pop.id}"]`);
    pop.addEventListener('beforetoggle', (e) => {
      const open = e.newState === 'open';
      if (invoker) invoker.classList.toggle('is-open', open);
      if (!open) return;
      const anchor = document.getElementById(pop.dataset.anchor) || invoker;
      const align = document.getElementById(pop.dataset.align) || invoker;
      if (!anchor || !align) return;
      const r = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, r.top - 20);
      const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 20);
      let above = pop.dataset.side === 'above';
      // The camera control moves to the top on touch screens; open toward the available space.
      if ((above ? spaceAbove : spaceBelow) < 160) above = spaceAbove > spaceBelow;
      pop.style.right = `${Math.max(8, window.innerWidth - align.getBoundingClientRect().right)}px`;
      if (above) {
        pop.style.top = 'auto';
        pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
        pop.style.maxHeight = `${spaceAbove}px`;
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.maxHeight = `${spaceBelow}px`;
      }
    });
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectMode(btn.getAttribute('data-mode'));
    });
  });

  cameraButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectCamera(btn.getAttribute('data-camera'), true);
      closePopovers();
    });
  });

  const camPrevBtn = document.getElementById('cam-prev');
  const camNextBtn = document.getElementById('cam-next');
  if (camPrevBtn) camPrevBtn.addEventListener('click', () => cycleCamera(-1));
  if (camNextBtn) camNextBtn.addEventListener('click', () => cycleCamera(1));

  timeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectTime(btn.getAttribute('data-time'));
    });
  });

  // A mouse click mustn't leave the focus on a HUD button, or Space (jump / ascend) and Enter would press it again
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  // Where you are: the place's name over its street corner, drawn as a pair of NYC street-name signs
  const roadNames = new Set(ROADS.map((r) => r.name));
  const placeNames = new Set(NYC_LANDMARKS.map((l) => l.name));
  let locationText = '';
  function renderLocation(label) {
    if (!elLocation || label === locationText) return;
    locationText = label;
    let place = '';
    let streets = label;
    const split = label.indexOf(' · ');
    if (split >= 0) {
      place = label.slice(0, split);
      streets = label.slice(split + 3);
    } else if (placeNames.has(label) || (!label.includes(' & ') && !roadNames.has(label))) {
      place = label;
      streets = '';
    }
    const nodes = [];
    if (place) {
      const el = document.createElement('div');
      el.className = 'location-place';
      el.textContent = place;
      nodes.push(el);
    }
    if (streets) {
      const row = document.createElement('div');
      row.className = 'location-signs';
      if (streets.startsWith('near ')) {
        streets = streets.slice(5);
        const near = document.createElement('span');
        near.className = 'location-near';
        near.textContent = 'near';
        row.appendChild(near);
      }
      for (const name of streets.split(' & ')) {
        const sign = document.createElement('span');
        sign.className = 'street-sign';
        sign.textContent = name;
        row.appendChild(sign);
      }
      nodes.push(row);
    }
    elLocation.replaceChildren(...nodes);
  }

  function teleportTo(x, z, heading = Math.PI) {
    if(experiment.benchmark)return {x:controllerManager.getActiveEntity().position.x,z:controllerManager.getActiveEntity().position.z};

    const destination = controllerManager.teleportActiveTo(x, z, heading);
    touchControls.reset();
    gamepadControls.reset();
    cameraSystem.resetForTeleport();
    selectCamera('chase', true);
    mapSystem.waypoint = {
      x: destination.x,
      z: destination.z,
      name: getLocationLabel(destination.x, destination.z)
    };
    return destination;
  }

  const mapSystem = new NYCMapSystem({
    controllerManager,
    cameraSystem,
    allBlocks: cityBlocks.allBlocks,
    deferCitywideRoads: true,
    onToggle: (open) => {
      controllerManager.resetInput();
      touchControls.setEnabled(!open);
      gamepadControls.setEnabled(!open);
      const mapHint = document.getElementById('fullmap-hover-info');
      if (open && touchControls.available && mapHint) {
        mapHint.textContent = 'Tap to teleport · Drag to pan · Use + / − to zoom';
      }
    },
    onTeleport: teleportTo
  });

  teleportButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-teleport');
      const loc = TELEPORT_LOCATIONS[key];
      if (loc) {
        teleportTo(loc.x, loc.z, loc.heading);
      }
      closePopovers();
    });
  });

  const openMapBtn = document.getElementById('btn-open-map');
  if (openMapBtn) openMapBtn.addEventListener('click', () => mapSystem.toggleFullMap(true));

  if (hudToggleBtn) {
    hudToggleBtn.addEventListener('click', () => {
      document.body.classList.toggle('hud-minimized');
      const isMin = document.body.classList.contains('hud-minimized');
      hudToggleBtn.setAttribute('aria-pressed', String(isMin));
      hudToggleBtn.setAttribute('aria-label', isMin ? 'Show HUD' : 'Hide HUD');
      hudToggleBtn.title = isMin ? 'Show the HUD [H]' : 'Clean view: hide the HUD [H]';
      if (isMin) closePopovers();
    });
  }

  // Global keyboard shortcuts for modes (1-4), cameras (V / 5-0), and HUD (H)
  window.addEventListener('keydown', (e) => {
    if (isTypingInField(e)) return;
    switch (e.code) {
      case 'Digit1':
        selectMode('person');
        break;
      case 'Digit2':
        selectMode('car');
        break;
      case 'Digit3':
        selectMode('cyclist');
        break;
      case 'Digit4':
        selectMode('helicopter');
        break;
      case 'Digit5':
        selectCamera('chase', true);
        break;
      case 'Digit6':
        selectCamera('action', true);
        break;
      case 'Digit7':
        selectCamera('pov', true);
        break;
      case 'Digit8':
        selectCamera('fifthAve', true);
        break;
      case 'Digit9':
        selectCamera('timesSquare', true);
        break;
      case 'Digit0':
        selectCamera('chryslerGCT', true);
        break;
      case 'KeyV':
        cycleCamera(e.shiftKey ? -1 : 1);
        break;
      case 'KeyH':
        if (hudToggleBtn) hudToggleBtn.click();
        break;
      case 'KeyN':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) audioSystem.setEnabled(!audioSystem.enabled);
        break;
      case 'KeyB':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !mapSystem.isFullMapOpen) audioSystem.honk(controllerManager.getActiveEntity());
        break;
    }
  });

  window.addEventListener('resize', () => {
    cameraSystem.onResize(window.innerWidth, window.innerHeight);
    renderer.setSize(window.innerWidth, window.innerHeight);
    placeModeIndicator();
    if (mapSystem.isFullMapOpen) {
      mapSystem.resizeFullCanvas();
      mapSystem.renderFullMap();
    }
  });

  // Initialize the UI and chase camera around the restored player, or the default taxi on a first visit.
  selectMode(controllerManager.activeMode);
  selectCamera('chase', true);
  selectTime('golden', true);
  // the web fonts change the buttons' widths once they arrive
  if (document.fonts) document.fonts.ready.then(placeModeIndicator);
  markInit('ui');
  let fixedCamera=null;
  if(experiment.benchmark){
    cameraSystem.update(0.016,0);
    fixedCamera={position:cameraSystem.currentPos.clone(),look:cameraSystem.currentLookAt.clone()};
    controllerManager.resetInput();
    window.UGNDebug?.log('info','Fixed benchmark camera',JSON.stringify({position:fixedCamera.position.toArray(),look:fixedCamera.look.toArray()}));
  }

  // Opt-in comparison: warm a limited number of visible pipelines in separate browser tasks.
  // Default Build 132 lazy path remains unchanged. Do not globally disable culling.
  if(!reducedGraphics&&new URLSearchParams(location.search).get('warmup')==='staged'){
    const started=performance.now();
    await showLoadingStage('Preparing visible shader batches...', 'warmup');
    cameraSystem.update(0.016,0);
    updateSceneCulling(cameraSystem.camera.position);
    const camera=cameraSystem.camera;
    camera.updateMatrixWorld(true);
    const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth);
    const jobs=[],seen=new Set();
    scene.traverseVisible(o=>{
      if(!o.isMesh||o.userData.shadowProxy||jobs.length>=96)return;
      if(o.frustumCulled&&!frustum.intersectsObject(o))return;
      const key=o.userData.sharesPipelineWith||o;
      if(seen.has(key))return;seen.add(key);jobs.push(o);
    });
    let done=0;
    // Initialize postFX targets as in the pinned upstream warm-up, with no city geometry.
    const visible=scene.visible;
    try{
      scene.visible=false;renderPipeline.render();
    }finally{scene.visible=visible;}
    try{
      renderer.setRenderTarget(scenePass.renderTarget);renderer.setMRT(sceneMRT);
      for(const object of jobs){
        await new Promise(resolve=>setTimeout(resolve,0));
        await renderer.compileAsync(object,camera,scene);
        done++;
        if(done%8===0||done===jobs.length)loadingStatus.textContent='Preparing visible shader batches... '+done+' / '+jobs.length;
      }
    }finally{renderer.setMRT(null);renderer.setRenderTarget(null);}
    window.UGNDebug?.log('gpu','Staged precompile comparison',JSON.stringify({jobs:jobs.length,done,elapsedMs:Math.round(performance.now()-started)}));
  }
  // Lazy shader compilation through the normal culled view, never the entire city.
  await showLoadingStage('Rendering nearby streets and the first frame...', 'warmup');
  // 6. Animation Loop
  let lastTime = performance.now();
  let elapsed = 0;
  let frameCount = 0;
  let fpsTimer = 0;
  let nextPlayerSave = 0;
  let warmedUp=false;
  let firstFrameReady=false;
  let frameInFlight=false;
  let nextQualityCheck=0;
  const frameMetrics=new FrameMetrics();
  let nextMetrics=0;
  document.addEventListener('visibilitychange',()=>frameMetrics.reset());

  if (elFps) elFps.textContent = '60';

  renderer.setAnimationLoop((now) => {
    try {
    if(gpuLost||(!firstFrameReady&&frameInFlight)||!frameGate.canSubmit()){if(firstFrameReady&&diagnosticsEnabled&&!document.hidden)frameMetrics.skip();return;}
    const rawDt = (now - lastTime) * 0.001;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    elapsed += dt;

    // Update 3rd-person controllers, camera, signals, traffic & vehicle collisions, building LODs, and dynamic shadow focus
    if(fixedCamera){
      controllerManager.resetInput();
      cameraSystem.currentPos.copy(fixedCamera.position);
      cameraSystem.currentLookAt.copy(fixedCamera.look);
      cameraSystem.camera.position.copy(fixedCamera.position);
      cameraSystem.camera.lookAt(fixedCamera.look);
      cameraSystem.camera.updateMatrixWorld(true);
    }else{
      gamepadControls.update(dt);
      controllerManager.update(dt, elapsed, cameraSystem.initialized ? cameraSystem.currentPos : null);
      cameraSystem.update(dt, elapsed);
    }
    if (firstFrameReady && terrainSettled && surveyStream) {surveyStream.setExtinction(lightingSystem.activePresetId==='extinction');const look=cameraSystem.currentLookAt,eye=cameraSystem.currentPos,dx=look.x-eye.x,dz=look.z-eye.z,len=Math.hypot(dx,dz)||1;surveyStream.update(controllerManager.getActiveEntity().position,now,{x:dx/len,z:dz/len});}
    streetDetails.signalClock.value = elapsed;
    trafficSystem.update(
      dt,
      elapsed,
      cameraSystem.currentPos,
      controllerManager.getActiveEntity(),
      controllerManager.activeMode,
      cameraSystem.camera
    );
    highwayTraffic.update(dt, cameraSystem.camera, controllerManager.getActiveEntity(), controllerManager.activeMode);
    if (!document.hidden && now >= nextPlayerSave) {
      savePlayerState();
      nextPlayerSave = now + 5000;
    }
    if (boroughs.update) boroughs.update(elapsed); // Roosevelt Island Tramway cabins
    cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
    if (cityBlocks.updateLights) cityBlocks.updateLights(cameraSystem.camera);
    if (streetDetails.update) streetDetails.update(cameraSystem.camera);
    lightingSystem.update(cameraSystem.currentPos);
    colorGrade.update();
    mapSystem.update();
    if (diagnosticsEnabled) {
      const p=controllerManager.getActiveEntity().position;
      document.documentElement.dataset.ugnPosition=JSON.stringify({x:p.x,y:p.y,z:p.z,mode:controllerManager.activeMode,terrainHeight:surveyStream?.groundAt(p.x,p.z)??null});
    }
    audioSystem.update(dt, elapsed, cameraSystem.camera, lightingSystem.activePresetId === 'midnight');
    updateSceneCulling(cameraSystem.camera.position);
    // Traffic collisions can move the player after controller updates; finalize moving hierarchies here.
    for (const root of dynamicRoots) root?.updateMatrixWorld();

    // Limit GPU submissions to one outstanding frame, including during shader compilation.
    frameInFlight=true;
    surveyStream?.updateLOD(cameraSystem.camera.position);
    const device=renderer.backend.device,first=!warmedUp;
    const cpuRenderStart=performance.now();
    let validation=Promise.resolve(null);
    if(first)device.pushErrorScope('validation');
    try{
    renderPipeline.render();
    }finally{
      if(first)validation=device.popErrorScope();
    }
    const submitted=frameGate.submit(device.queue.onSubmittedWorkDone());
    if(firstFrameReady&&diagnosticsEnabled&&!document.hidden){
      frameMetrics.record(now,performance.now()-cpuRenderStart);
      if(now>=nextMetrics){nextMetrics=now+1000;document.documentElement.dataset.ugnPerformance=JSON.stringify({...frameMetrics.snapshot(),renderer:rendererCounters(renderer.info),experiment,fixedCamera:fixedCamera?{position:fixedCamera.position.toArray(),look:fixedCamera.look.toArray()}:null,terrainReady:document.documentElement.dataset.ugnTerrainReady==='true',stream:surveyStream?.stats()??null,renderScale,pendingFrames:frameGate.pending});}
    }
    if (!warmedUp) {
      warmedUp = true;
      markInit('firstFrame');
      window.UGNDebug?.log('gpu','Concrete WGSL generation counts',JSON.stringify(wgslStats));
      document.documentElement.dataset.ugnWGSLStats=JSON.stringify(wgslStats);
      // The loading screen stays up until the GPU has got through the first frame (and the pipelines its warm-up
      // compiled), i.e. until the city is actually on screen
      beginLoadingStage('Waiting for graphics to finish the first frame...', 'gpu');
      let firstFrameTimer;
      const deadline=new Promise((_,reject)=>{firstFrameTimer=setTimeout(()=>reject(new Error('First GPU frame timed out')),60000);});
      Promise.race([Promise.all([submitted,validation]),deadline]).then(([,error]) => {
        if(gpuLost)return;
        if(error||firstGPUError)throw Error(error?.message||firstGPUError);
        markInit('gpu');
        console.log(`[init] ${initTimings.join(', ')}`);
        initTimings = null;
        setLoadingProgress(1);
        if (loadingOverlay) loadingOverlay.classList.add('hidden');
        audioSystem.ready = true;
        firstFrameReady=true;
        document.documentElement.dataset.ugnWorldReady='true';
        void startSurveyTerrain();
        mapSystem.startCitywideRoads?.();
      }).catch(error=>{
        gpuLost=true;renderer.setAnimationLoop(null);
        console.error('First GPU frame failed',error);
        showStartupFailure('The graphics engine could not finish its first frame.');
      }).finally(()=>{clearTimeout(firstFrameTimer);frameInFlight=false;});
    }else{
      submitted.catch(error=>{gpuLost=true;renderer.setAnimationLoop(null);showStartupFailure('The graphics engine stopped rendering.');console.error(error);}).finally(()=>{frameInFlight=false;});
    }

    // Telemetry uses wall time, not the clamped simulation step, so slow frames and high-refresh displays report
    // their actual frame rate (updates DOM every 250ms).
    frameCount++;
    fpsTimer += Math.max(0, rawDt);
    if (fpsTimer >= 0.25) {
      const currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;

      const activeEnt = controllerManager.getActiveEntity();
      const mode = controllerManager.activeMode;
      const mph = Math.round(Math.abs(activeEnt.speed) * 2.237);
      const altFt = Math.max(0, Math.round(activeEnt.position.y * 3.281));

      if(firstFrameReady && reducedGraphics && now>=nextQualityCheck){nextQualityCheck=now+4000;const scale=nextScale(renderScale,1000/Math.max(currentFps,1));if(scale!==renderScale){renderScale=scale;renderer.setPixelRatio(scale);}}
      if(diagnosticsEnabled)document.documentElement.dataset.ugnResources=JSON.stringify({...(surveyStream?.stats()||{}),pendingFrames:frameGate.pending,renderScale});
      if (elFps) {
        elFps.textContent = String(currentFps);
        elFps.className = currentFps >= 50 ? 'fps-ok' : currentFps >= 30 ? 'fps-warn' : 'fps-bad';
      }
      if (elSpeed) elSpeed.textContent = String(mph);
      if (elSpeedMeter) elSpeedMeter.style.transform = `scaleX(${Math.min(1, mph / (topSpeedMph[mode] || 80))})`;
      if (elAltitude) elAltitude.textContent = altFt.toLocaleString('en-US');
      // The street corner of the player on the follow cameras, of the camera itself on the scenic ones
      const where = cameraSystem.getActivePreset().category === 'follow' ? activeEnt.position : cameraSystem.currentPos;
      renderLocation(getLocationLabel(where.x, where.z));
    }
    } catch(error) {
      gpuLost=true;renderer.setAnimationLoop(null);
      console.error('UGN render loop failed',error);
      showStartupFailure('The graphics engine encountered a rendering error.');
    }
  });
}

initApp().catch(error=>{
  console.error('UGN startup failed',error);
  showStartupFailure('Project: Extinction could not finish initializing.');
});
