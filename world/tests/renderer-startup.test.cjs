const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// Exercise the production initialization up to scene creation with a fake GPU device.
// This catches quality switches that accidentally replace the many-light strategy.
const source = readFileSync(join(__dirname, '../js/main.js'), 'utf8');
const start = source.indexOf('async function initApp() {');
const end = source.indexOf('  // 2. Scene, atmosphere and lighting', start);
assert.ok(start >= 0 && end > start, 'renderer startup section is present');
const initialize = source.slice(start, end) + '\nreturn renderer;\n}\ninitApp();';

async function startup(search, core = true) {
  const { deviceProfile, FrameGate } = await import('../js/ugn-gpu-budget.mjs');
  const device = {
    features: new Set(core ? ['core-features-and-limits'] : []),
    limits: { maxBufferSize: 268435456, maxTextureDimension2D: 8192 },
    addEventListener() {},
    lost: new Promise(() => {})
  };
  class WebGPURenderer {
    constructor(options) {
      this.options = options;
      this.backend = { isWebGPUBackend: true, device };
      this.shadowMap = {};
      this.domElement = {};
    }
    setPixelRatio(ratio) { this.ratio = ratio; }
    setSize(width, height) { this.size = [width, height]; }
    async init() {}
    setAnimationLoop() {}
  }
  class ClusteredLighting {
    constructor(...limits) { this.limits = limits; }
  }
  const dataset = {};
  const elements = {
    'canvas-container': { appendChild() {} },
    'loading-progress': { style: {} },
    'loading-status': {}
  };
  let workaroundInstalled = false;
  const renderer = await vm.runInNewContext(initialize, {
    URLSearchParams,
    location: { search },
    window: { innerWidth: 1280, innerHeight: 720 },
    document: { hidden: true, documentElement: { dataset }, getElementById: id => elements[id] },
    navigator: { userAgent: 'Chromium test harness' },
    performance: { now: () => 0 },
    console: { info() {} },
    THREE: { WebGPURenderer },
    ClusteredLighting,
    renderExperiment: () => ({}),
    deviceProfile,
    FrameGate,
    installConcreteWGSLFloats(backend) {
      assert.equal(backend.device, device);
      workaroundInstalled = true;
      return true;
    }
  }, { filename: 'main.js renderer startup' });
  assert.ok(renderer.lighting instanceof ClusteredLighting, 'all quality levels retain clustered local lights');
  assert.deepEqual(renderer.lighting.limits, [256, 32, 28, 48], 'existing light budgets are retained');
  assert.equal(workaroundInstalled, true, 'WebGPU WGSL compatibility workaround remains installed');
  return renderer;
}

test('default reduced graphics bounds local-light work while reducing effects', async () => {
  const renderer = await startup('');
  assert.equal(renderer.shadowMap.enabled, false);
  assert.equal(renderer.options.antialias, false);
  assert.equal(renderer.ratio, 0.65);
});

test('explicit reduced graphics keeps clustered lighting', async () => {
  const renderer = await startup('?graphics=low');
  assert.equal(renderer.ratio, 0.65);
});

test('high graphics preserves its existing shadows, scale and clustered lighting', async () => {
  const renderer = await startup('?graphics=high');
  assert.equal(renderer.shadowMap.enabled, true);
  assert.equal(renderer.options.antialias, true);
  assert.equal(renderer.ratio, 1);
});

test('compatibility profile reduces effects without expanding every local light', async () => {
  const renderer = await startup('?graphics=high', false);
  assert.equal(renderer.shadowMap.enabled, false);
  assert.equal(renderer.ratio, 0.65);
});
