const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadModule } = require('./helpers/module.cjs');

const root = join(__dirname, '..');
const read = (path) => readFileSync(join(root, path));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const boroughs = { Brooklyn: 'brooklyn', Queens: 'queens', Bronx: 'bronx', 'Staten Island': 'statenIsland' };
const expectedCounts = { brooklyn: [28, 20879], queens: [23, 36066], bronx: [26, 8954], statenIsland: [4, 8981] };
const projected = (lon, lat) => ({
  x: -54.351 + 73845.537 * (lon + 73.98185) - 53872.251 * (lat - 40.75318),
  z: 69.424 - 40967.61 * (lon + 73.98185) - 97106.601 * (lat - 40.75318)
});
let data, generator, config, polygon, GEO, source, landAt, lands;

test.before(async () => {
  [{ OUTER_BOROUGH_GEODATA: data }, generator, config, polygon, { GEO }] = await Promise.all([
    import('../js/outer-borough-geodata.mjs'), import('../tools/build-outer-borough-geodata.mjs'),
    import('../js/city-config.js'), import('../js/polygon.js'), import('../js/nyc-geodata.js')
  ]);
  source = JSON.parse(read('tools/data/dcp_boroughs.json'));
  // Execute the actual renderer's spatial index, land registration, raster and
  // query code without constructing graphics materials or requiring a GPU.
  const renderer = read('js/boroughs.js').toString();
  const start = renderer.indexOf('const ARTIFICIAL_EDGE =');
  const end = renderer.indexOf('// Distance from (x, z) to a land mass');
  assert.ok(start >= 0 && end > start);
  const scope = { ...config, ...polygon };
  vm.runInNewContext(renderer.slice(start, end) + '\nthis.result = { landAt, LAND };', scope);
  ({ landAt, LAND: lands } = scope.result);
});

test('outer coastlines reproduce the recorded DCP snapshot and leave Build 71 Manhattan data unchanged', async () => {
  assert.equal(data.source.sha256, '7aa44d9fb611f2f518a226ff994a6516a261a8ce982ccf1e7b37d663687f443c');
  assert.equal(hash(read('tools/data/dcp_boroughs.json')), data.source.sha256);
  assert.equal(hash(read('js/nyc-geodata.js')), 'aa47ef2b62cfdbdc9d81332810fdfe2b17352576b9871b506cf76417ece9cc27');
  assert.equal(await generator.generatedOuterBoroughModule(), read('js/outer-borough-geodata.mjs').toString());
  assert.deepEqual(Object.keys(data.boroughs).sort(), Object.values(boroughs).sort());
  assert.equal(data.frame.units, 'metres');
  assert.equal(data.frame.simplificationMetres, 0);
  assert.equal(data.frame.minimumPolygonArea, 0);
});

test('all 81 official outer-borough polygons and 74880 outline vertices use the unchanged world frame', () => {
  let totalPolygons = 0, totalVertices = 0;
  for (const [name, key] of Object.entries(boroughs)) {
    const input = source.features.find((feature) => feature.properties.boroname === name).geometry.coordinates;
    const rings = data.boroughs[key];
    assert.deepEqual([rings.length, data.counts[key].vertices], expectedCounts[key], name);
    assert.equal(input.length, rings.length, name + ' source polygon count');
    assert.deepEqual([...data.counts[key].sourcePolygonOrder].sort((a, b) => a - b), input.map((_, index) => index));
    for (let i = 0; i < rings.length; i++) {
      const polygon = input[data.counts[key].sourcePolygonOrder[i]];
      assert.equal(polygon.length, 1, name + ' has no source interior ring to lose');
      const outline = polygon[0].slice(0, -1);
      const ring = rings[i];
      assert.equal(ring.length, outline.length * 2);
      const first = projected(...outline[0]);
      const reverse = Math.hypot(first.x - ring[0], first.z - ring[1]) > 0.0008;
      for (let j = 0; j < outline.length; j++) {
        const point = projected(...outline[reverse ? outline.length - 1 - j : j]);
        assert.ok(Math.hypot(point.x - ring[j * 2], point.z - ring[j * 2 + 1]) <= 0.0008,
          name + ' source polygon ' + data.counts[key].sourcePolygonOrder[i] + ' vertex ' + j + ' stays within 1 mm');
      }
      totalPolygons++;
      totalVertices += outline.length;
    }
  }
  assert.equal(totalPolygons, 81);
  assert.equal(totalVertices, 74880);
});

test('renderer registers every official polygon, including all three smaller Staten islands', () => {
  for (const [key, borough] of [['brooklyn', 'brooklyn'], ['queens', 'queens'], ['bronx', 'bronx'], ['statenIsland', 'si']]) {
    assert.equal(lands.filter((land) => land.borough === borough && !land.filler).length, expectedCounts[key][0], borough);
  }
  assert.ok(lands.length < 255, 'land ids fit the existing Uint8 raster and reserve 255 for shore edges');
  for (const [name, lon, lat] of [
    ['Pralls Island', -74.1598038383762, 40.642881868404366],
    ['Hoffman Island', -74.05391742716157, 40.57885150888955],
    ['Swinburne Island', -74.05006911812087, 40.56591085378349]
  ]) {
    const point = projected(lon, lat), land = landAt(point.x, point.z);
    assert.ok(land, name + ' is land');
    assert.equal(land.borough, 'si', name + ' belongs to Staten Island');
    assert.equal(land.id, 'minor', name + ' retains the existing island land treatment');
  }
});

test('harbor, river and creek channels remain water while borough interiors and Rockaway remain land', () => {
  for (const [name, lon, lat] of [
    ['Narrows', -74.047, 40.606], ['Upper Bay', -74.04, 40.65],
    ['Jamaica Bay channel', -73.884, 40.611], ['East River south', -73.99, 40.708],
    ['East River north', -73.968, 40.716], ['Newtown Creek west', -73.961, 40.736],
    ['Newtown Creek east', -73.949, 40.7385]
  ]) {
    const point = projected(lon, lat);
    assert.equal(landAt(point.x, point.z), null, name + ' stays open water');
  }
  for (const [name, borough, lon, lat] of [
    ['Brooklyn', 'brooklyn', -73.985, 40.6915], ['Queens', 'queens', -73.9435, 40.747],
    ['Bronx', 'bronx', -73.925, 40.826], ['Staten Island', 'si', -74.076, 40.636],
    ['Broad Channel', 'queens', -73.8265, 40.615], ['Rockaway', 'queens', -73.815, 40.586]
  ]) {
    const point = projected(lon, lat);
    assert.equal(landAt(point.x, point.z)?.borough, borough, name + ' has the right borough');
  }
});

test('mainland selection uses area, so a densely sampled small island cannot replace the borough', () => {
  const { biggestRing } = loadModule(read('js/city-config.js').toString() + '\nexport { biggestRing };', {
    imports: { './nyc-geodata.js': { GEO }, './outer-borough-geodata.mjs': { OUTER_BOROUGH_GEODATA: data }, './polygon.js': polygon }
  });
  const mainland = [0, 0, 100, 0, 100, 100, 0, 100];
  const denseIsland = [200, 0, 202, 0, 204, 0, 206, 0, 208, 0, 210, 0, 210, 10, 200, 10];
  assert.equal(biggestRing([denseIsland, mainland]), mainland);
  for (const [rings, main] of [
    [config.BROOKLYN_POLYGONS, config.LONG_ISLAND_POLYGONS[0]],
    [config.QUEENS_POLYGONS, config.LONG_ISLAND_POLYGONS[1]],
    [config.BRONX_POLYGONS, config.BRONX_POLYGON],
    [config.STATEN_ISLAND_POLYGONS, config.STATEN_ISLAND_POLYGON]
  ]) {
    const area = (ring) => Math.abs(polygon.polygonArea(ring));
    assert.equal(area(main), Math.max(...rings.map(area)));
  }
});

test('a future source with interior water rings is rejected instead of silently filling the water', () => {
  const square = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
  const fixture = { type: 'FeatureCollection', features: Object.keys(boroughs).map((boroname) => ({
    type: 'Feature', properties: { boroname }, geometry: { type: 'MultiPolygon', coordinates: [[square]] }
  })) };
  fixture.features[0].geometry.coordinates[0].push([[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8], [0.2, 0.2]]);
  assert.throws(() => generator.projectOuterBoroughs(fixture, 'fixture'), /interior rings/);
});
