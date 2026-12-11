const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

const main = readFileSync(join(__dirname, '../js/main.js'), 'utf8');
const start = main.indexOf('  const isFirefox =');
const end = main.indexOf('  container.appendChild(renderer.domElement);', start);
assert.ok(start >= 0 && end > start, 'production renderer setup is present');
const setup = main.slice(start, end) + '\nrenderer;';

class ClusteredLighting {
  constructor(maxLights, tileSize, zSlices, maxLightsPerCluster) {
    Object.assign(this, {maxLights, tileSize, zSlices, maxLightsPerCluster});
  }
}
class WebGPURenderer {
  constructor(options) { this.options = options; this.shadowMap = {}; }
  setPixelRatio(value) { this.pixelRatio = value; }
  setSize(width, height) { this.size = [width, height]; }
}
function configure(reducedGraphics, userAgent = 'Chrome') {
  return vm.runInNewContext(setup, {reducedGraphics, navigator:{userAgent},
    THREE:{WebGPURenderer}, ClusteredLighting, window:{innerWidth:1280,innerHeight:800}});
}

test('both graphics modes retain bounded clustered lighting for the full city light pool', () => {
  for (const reduced of [true, false]) {
    const renderer = configure(reduced);
    assert.ok(renderer.lighting instanceof ClusteredLighting,
      'low graphics must not expand every local light into every material shader');
    assert.equal(renderer.lighting.maxLights, 256);
    assert.equal(renderer.lighting.maxLightsPerCluster, 48);
    assert.equal(renderer.lighting.tileSize, 32);
    assert.equal(renderer.lighting.zSlices, 28);
  }
});

test('reduced graphics still lowers resolution and disables shadows and antialiasing', () => {
  const low = configure(true), normal = configure(false), firefox = configure(false, 'Firefox/162.0');
  assert.equal(low.pixelRatio, .65);
  assert.equal(low.shadowMap.enabled, false);
  assert.equal(low.options.antialias, false);
  assert.equal(normal.pixelRatio, 1);
  assert.equal(normal.shadowMap.enabled, true);
  assert.equal(normal.options.antialias, true);
  assert.equal(firefox.options.antialias, false);
  assert.equal(low.options.reversedDepthBuffer, true);
});
