const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const main = readFileSync(join(__dirname, '../js/main.js'), 'utf8');
const failureStart = main.indexOf('  let gpuLost=false;');
const failureEnd = main.indexOf("  markInit('renderer');", failureStart);
const loopStart = main.indexOf('  // 6. Animation Loop');
const loopEnd = main.lastIndexOf('\n}\n\ninitApp();');
assert.ok(failureStart >= 0 && failureEnd > failureStart && loopStart > failureEnd && loopEnd > loopStart);
const productionLoop = main.slice(failureStart, failureEnd) + main.slice(loopStart, loopEnd);
const settle = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function start(reducedGraphics) {
  const fence = deferred(), loss = deferred();
  const state = {draws: 0, culls: 0, fences: 0, updates: 0, hidden: false, links: []};
  const position = {x: 0, y: 0, z: 0};
  const entity = {position, speed: 0};
  const noop = () => {};
  const renderer = {
    backend: {device: {lost: loss.promise, queue: {onSubmittedWorkDone() { state.fences++; return fence.promise; }}}},
    setAnimationLoop(fn) { state.loop = fn; }
  };
  const document = {hidden: false, documentElement: {dataset: {}}, createElement: () => ({})};
  const loadingStatus = {textContent: '', append(link) {state.links.push(link);}};
  const audioSystem = {update: noop, ready: false};
  vm.runInNewContext(productionLoop, {
    reducedGraphics, renderer, document, loadingStatus, URL,
    location: {href: 'https://example.test/world/index.html?survey=queens' + (reducedGraphics ? '&graphics=low' : '')},
    loadingOverlay: {classList: {add() {state.hidden = true;}, remove() {state.hidden = false;}}},
    performance: {now: () => 0}, console: {log: noop, error: noop},
    gamepadControls: {update() {state.updates++;}},
    controllerManager: {update: noop, activeMode: 'car', getActiveEntity: () => entity},
    cameraSystem: {initialized: true, currentPos: position, camera: {position}, update: noop},
    surveyStream: null, streetDetails: {signalClock: {}, update: noop}, trafficSystem: {update: noop},
    highwayTraffic: {update: noop}, savePlayerState: noop, boroughs: {update: noop},
    cityBlocks: {update: noop, updateLights: noop}, lightingSystem: {update: noop, activePresetId: 'golden'},
    colorGrade: {update: noop}, mapSystem: {update: noop}, diagnosticsEnabled: false,
    audioSystem, updateSceneCulling() {state.culls++;}, dynamicRoots: [],
    scene: {traverseVisible: noop}, renderPipeline: {render() {state.draws++;}},
    markInit: noop, beginLoadingStage: noop, setLoadingProgress: noop, initTimings: [], elFps: null
  });
  return {state, fence, loss, document, loadingStatus, audioSystem, callback: state.loop};
}

test('a pending first GPU frame blocks subsequent submissions and resumes after its fence', async () => {
  for (const reduced of [true, false]) {
    const run = start(reduced);
    run.callback(1);
    const firstDraws = run.state.draws;
    assert.equal(firstDraws, reduced ? 1 : 2, 'normal mode retains the original shadow warm-up');
    assert.equal(run.state.culls, reduced ? 1 : 0, 'low starts with the ordinary distance culling');
    run.callback(2);
    run.callback(3);
    assert.equal(run.state.draws, firstDraws);
    assert.equal(run.state.fences, 1);
    assert.equal(run.state.updates, 1);
    assert.equal(run.state.hidden, false);
    assert.notEqual(run.document.documentElement.dataset.ugnWorldReady, 'true');
    run.fence.resolve();
    await settle();
    assert.equal(run.document.documentElement.dataset.ugnWorldReady, 'true');
    assert.equal(run.audioSystem.ready, true);
    assert.equal(run.state.hidden, true);
    run.callback(4);
    assert.equal(run.state.draws, firstDraws + 1);
    assert.equal(run.state.fences, 1, 'steady-state rendering does not add a per-frame queue wait');
    assert.equal(run.state.culls, reduced ? 2 : 1);
  }
});

test('device loss before the first fence prevents ready and does not offer low mode twice', async () => {
  const run = start(true);
  run.callback(1);
  run.loss.resolve({message: 'Test device loss'});
  await settle();
  run.fence.resolve();
  await settle();
  assert.equal(run.document.documentElement.dataset.ugnWorldReady, 'false');
  assert.equal(run.state.loop, null);
  assert.equal(run.state.hidden, false);
  assert.equal(run.audioSystem.ready, false);
  assert.match(run.loadingStatus.textContent, /Reduced graphics was already enabled/);
  const retry = new URL(run.state.links[0].href);
  assert.equal(retry.searchParams.get('survey'), 'queens');
  assert.equal(retry.searchParams.has('graphics'), false);
  run.callback(2);
  assert.equal(run.state.draws, 1);
});

test('a rejected first-frame fence stops rendering and leaves a visible failure', async () => {
  const run = start(false);
  run.callback(1);
  run.fence.reject(new Error('Test queue failure'));
  await settle();
  assert.equal(run.document.documentElement.dataset.ugnWorldReady, 'false');
  assert.equal(run.state.loop, null);
  assert.equal(run.state.hidden, false);
  assert.match(run.loadingStatus.textContent, /first graphics frame failed/);
  assert.equal(new URL(run.state.links[0].href).searchParams.get('graphics'), 'low');
});

test('preview defaults to the standard Build 71 graphics path with reduced mode optional', () => {
  const html = readFileSync(join(__dirname, '../../geography-preview.html'), 'utf8');
  const starts = [...html.matchAll(/class="card" href="([^"]+)"/g)].map(match => new URL(match[1].replaceAll('&amp;', '&'), 'https://example.test/'));
  assert.equal(starts.length, 5);
  assert.ok(starts.every(url => !url.searchParams.has('graphics')));
  assert.match(html, /href="\.\/world\/index.html\?graphics=low"/);
});
