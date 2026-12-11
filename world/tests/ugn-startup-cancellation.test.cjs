const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const main = readFileSync(join(__dirname, '../js/main.js'), 'utf8');
const start = main.indexOf('  const COMPILE_POOL =');
const end = main.lastIndexOf('\n}\n\ninitApp();');
assert.ok(start >= 0 && end > start, 'production precompile and animation setup are present');
// Preserve the production worker loop, awaited startup transitions and actual
// setAnimationLoop call. The registered animation callback is never invoked.
const startup = '(async () => {\n' + main.slice(start, end) + '\n})();';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return {promise, resolve};
}

function harness({blockCompilation = false, loseDuringWarmup = false} = {}) {
  const started = [], pending = [], messages = [], stages = [], animations = [], progress = [];
  const firstStarted = deferred();
  // More batches than the worker pool, with two objects sharing each material:
  // cancellation must stop both later batches and the rest of an active batch.
  const objects = Array.from({length: 40}, (_, index) => ({
    index, isMesh: true, frustumCulled: true, userData: {}, material: null
  }));
  for (let i = 0; i < objects.length; i += 2) objects[i].material = objects[i + 1].material = {};
  let text = '';
  const loadingStatus = {
    get textContent() { return text; },
    set textContent(value) { text = value; messages.push(value); }
  };
  const context = {
    gpuLost: false, reducedGraphics: false, loadingStatus, elFps: null,
    scheduler: {yield: async () => {}}, performance: {now: () => 0}, console,
    scene: {visible: true, traverseVisible: (visit) => objects.forEach(visit)},
    scenePass: {renderTarget: {}}, sceneMRT: {}, cameraSystem: {camera: {}},
    renderPipeline: {render() {}}, markInit() {},
    setStageProgress: (value) => progress.push(value),
    async showLoadingStage(message, stage) {
      stages.push(stage);
      loadingStatus.textContent = message;
      if (loseDuringWarmup && stage === 'warmup') loseDevice();
    },
    renderer: {
      setRenderTarget() {}, setMRT() {},
      compileAsync(object) {
        started.push(object.index);
        firstStarted.resolve();
        // Let wrongly scheduled work finish after loss, so a regression fails
        // assertions instead of leaving the test stuck on another deferred job.
        if (!blockCompilation || context.gpuLost) return Promise.resolve();
        const task = deferred();
        pending.push(task);
        return task.promise;
      },
      setAnimationLoop: (callback) => animations.push(callback)
    }
  };
  function loseDevice() {
    context.gpuLost = true;
    loadingStatus.textContent = 'Graphics device lost.';
  }
  return {context, started, pending, messages, stages, animations, progress, objects,
    firstStarted: firstStarted.promise, loseDevice,
    run: () => vm.runInNewContext(startup, context, {filename: 'main-startup.js'})};
}

test('device loss cancels queued shader work and preserves failure UI without registering animation', async () => {
  const control = harness();
  await control.run();
  assert.equal(control.started.length, control.objects.length, 'healthy startup compiles every object');
  assert.equal(control.animations.length, 1, 'the same production fragment can register animation');

  const cancelled = harness({blockCompilation: true});
  const completion = cancelled.run();
  await cancelled.firstStarted;
  await new Promise(setImmediate);
  const inFlight = cancelled.started.length;
  assert.ok(inFlight > 0 && inFlight < cancelled.objects.length, 'loss occurs with queued work remaining');
  cancelled.loseDevice();
  const failureIndex = cancelled.messages.length - 1;
  cancelled.pending.forEach((task) => task.resolve());
  await completion;
  assert.equal(cancelled.started.length, inFlight, 'no later object or batch starts after device loss');
  assert.deepEqual(cancelled.progress, [], 'cancelled batches do not report successful progress');
  assert.deepEqual(cancelled.messages.slice(failureIndex), ['Graphics device lost.'], 'failure text is not overwritten');
  assert.ok(!cancelled.stages.includes('warmup'), 'startup does not advance to preparing the first frame');
  assert.equal(cancelled.animations.length, 0);
  assert.ok(cancelled.objects.every((object) => object.frustumCulled), 'temporary culling overrides are restored');

  const duringTransition = harness({loseDuringWarmup: true});
  await duringTransition.run();
  assert.equal(duringTransition.context.loadingStatus.textContent, 'Graphics device lost.');
  assert.equal(duringTransition.animations.length, 0, 'loss during the awaited warmup transition also prevents animation');
});
