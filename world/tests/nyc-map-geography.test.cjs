const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, before } = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const source = readFileSync(join(__dirname, '../js/nyc-map.js'), 'utf8');
let config, GEO, toWorld, pointInPolygon;
before(async () => {
  const moduleAt = (name) => import(pathToFileURL(join(__dirname, '../js/', name)));
  [config, { GEO }, { toWorld }, { pointInPolygon }] = await Promise.all([
    moduleAt('city-config.js'), moduleAt('nyc-geodata.js'), moduleAt('nyc-survey.mjs'), moduleAt('polygon.js')
  ]);
});

function target() {
  const handlers = new Map();
  return {
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    dispatch(type, event = {}) { for (const fn of handlers.get(type) || []) fn(event); }
  };
}

class Path2D {
  rings = [];
  moveTo(x, z) { this.rings.push([{ x, z }]); }
  lineTo(x, z) { this.rings.at(-1).push({ x, z }); }
  closePath() {}
}

function harness(width, height) {
  const canvas = {
    ...target(), style: {}, clientWidth: width, clientHeight: height, getContext: () => ({}),
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height })
  };
  const viewAll = target(), zoomOut = target();
  const elements = { 'fullmap-canvas': canvas, 'map-view-all': viewAll, 'map-zoom-out': zoomOut };
  const document = { ...target(), getElementById: (id) => elements[id] || null };
  const window = { ...target(), innerWidth: width, innerHeight: height, devicePixelRatio: 1 };
  const modules = loadModule(source + '\nexport { cityMapBounds, mapLayers, citywideStreetLayers };\nexport function setRoads(records) { citywideRoads = { records }; }', {
    imports: { './city-config.js': config, './nyc-geodata.js': { GEO } },
    globals: { window, document, Path2D }
  });
  // This is the actual helicopter travel box, which includes substantial ocean and land outside NYC.
  const corners = [[-74.27, 40.49], [-74.27, 40.92], [-73.69, 40.49], [-73.69, 40.92]].map((p) => toWorld(...p));
  const travelBounds = {
    minX: Math.min(...corners.map((p) => p.x)), maxX: Math.max(...corners.map((p) => p.x)),
    minZ: Math.min(...corners.map((p) => p.z)), maxZ: Math.max(...corners.map((p) => p.z))
  };
  const map = new modules.NYCMapSystem({ controllerManager: {
    citywideBounds: travelBounds, getActiveEntity: () => ({ position: { x: 0, z: 0 } })
  } });
  map.renderFullMap = () => {};
  map.resizeFullCanvas();
  return { map, canvas, viewAll, zoomOut, travelBounds, ...modules };
}

function cityRings() {
  return [config.MANHATTAN_COASTLINE, config.UPPER_MANHATTAN_POLYGON,
    ...config.BROOKLYN_POLYGONS, ...config.QUEENS_POLYGONS, ...config.BRONX_POLYGONS, ...config.STATEN_ISLAND_POLYGONS,
    config.ROOSEVELT_ISLAND_POLYGON, config.GOVERNORS_ISLAND_POLYGON, config.RANDALLS_ISLAND_POLYGON,
    config.LIBERTY_ISLAND_POLYGON, config.ELLIS_ISLAND_POLYGON, config.MILL_ROCK_POLYGON];
}

function onScreen(map, p, width, height) {
  const x = width / 2 + (p.x - map.viewCenterX) * map.viewZoom;
  const y = height / 2 + (p.z - map.viewCenterZ) * map.viewZoom;
  return x >= 0 && x <= width && y >= 0 && y <= height;
}

for (const [width, height] of [[320, 180], [360, 640], [844, 210]]) {
  test(`View All contains every measured NYC shoreline vertex at ${width}×${height}`, () => {
    const h = harness(width, height);
    h.viewAll.dispatch('click');
    const points = cityRings().flat();
    const minX = Math.min(...points.map((p) => p.x)), maxX = Math.max(...points.map((p) => p.x));
    const minZ = Math.min(...points.map((p) => p.z)), maxZ = Math.max(...points.map((p) => p.z));
    assert.equal(h.map.viewCenterX, (minX + maxX) / 2);
    assert.equal(h.map.viewCenterZ, (minZ + maxZ) / 2);
    assert.notEqual(h.map.viewCenterX, (h.travelBounds.minX + h.travelBounds.maxX) / 2);
    const missing = points.filter((p) => !onScreen(h.map, p, width, height));
    assert.equal(missing.length, 0, `${missing.length} actual coastline vertices were clipped`);
  });
}

test('wheel and button zoom-out use the same phone-scale floor and never jump inward after View All', () => {
  const h = harness(320, 180);
  h.viewAll.dispatch('click');
  const beforeZoom = h.map.viewZoom;
  const anchor = h.map.screenToWorld(50, 30, 320, 180);
  const wheel = () => h.canvas.dispatch('wheel', { clientX: 50, clientY: 30, deltaY: 1, preventDefault() {} });
  wheel();
  assert.ok(h.map.viewZoom < beforeZoom, 'outward wheel input must reduce the scale');
  const afterAnchor = h.map.screenToWorld(50, 30, 320, 180);
  assert.ok(Math.abs(afterAnchor.x - anchor.x) < 1e-8 && Math.abs(afterAnchor.z - anchor.z) < 1e-8);
  for (let i = 0; i < 20; i++) wheel();
  assert.equal(h.map.viewZoom, h.map.minimumZoom());
  h.viewAll.dispatch('click');
  for (let i = 0; i < 20; i++) h.zoomOut.dispatch('click');
  assert.equal(h.map.viewZoom, h.map.minimumZoom());
});

test('street search frames the measured ends of Hylan Boulevard on a short phone viewport', () => {
  const h = harness(320, 180);
  // Actual NYC street records at the four extrema, from the packaged citywide-streets snapshot.
  const records = [
    ['HYLAN BLVD', 0, 6, [-6625.7, 35562.5, -6647.2, 35580.3]],
    ['HYLAN BLVD', 6.7, 1, [1616.5, 18754.9, 1623.3, 18776.7]],
    ['HYLAN BLVD', 10.4, 1, [1352.4, 16760, 1333.2, 16797.4]]
  ];
  h.setRoads(records);
  h.map.search('hylan');
  assert.ok(h.map.searchPath, 'the real street-search path must be highlighted');
  for (const [, , , points] of records) for (let i = 0; i < points.length; i += 2) {
    assert.ok(onScreen(h.map, { x: points[i], z: points[i + 1] }, 320, 180));
  }
});

test('atlas land retains measured islands without filling Atlantic water with horizon scenery', () => {
  const h = harness(360, 640);
  const layers = h.mapLayers();
  const rings = [...layers.land.rings, ...layers.islands.rings, ...layers.manhattan.rings, ...(layers.fillers?.rings || [])];
  const contains = (p) => rings.some((ring) => pointInPolygon(ring, p.x, p.z));
  const atlantic = toWorld(-73.70, 40.55);
  assert.ok(pointInPolygon(config.NASSAU_POLYGON, atlantic.x, atlantic.z), 'the old rectangular horizon filled this water');
  assert.equal(contains(atlantic), false);
  for (const [lon, lat] of [
    [-74.1598038383762, 40.642881868404366], // Pralls
    [-74.05391742716157, 40.57885150888955], // Hoffman
    [-74.05006911812087, 40.56591085378349], // Swinburne
    [-73.8265, 40.615], // Broad Channel
    [-73.815, 40.586] // Rockaway
  ]) assert.ok(contains(toWorld(lon, lat)), `measured land missing at ${lon},${lat}`);
});

test('ferry routes cannot appear as roads, labels or street-search results while Ferry St remains', () => {
  const h = harness(360, 640);
  // Source CSCL records retain their RW_TYPE; a street name containing "ferry" is still a real street.
  const data = h.citywideStreetLayers({ sourceCount: 3, records: [
    ['BELFORD-WFC FERRY RTE', 0, 14, [-191.9, 7359.9, -135, 7534.6]],
    ['FERRY ST', 12.2, 1, [-5087.1, 17148.5, -5087, 17189.5]],
    ['IKEA EXPRESS FERRY RTE', 0, 14, [1261.7, 9322.7, 1308.9, 9396.1]]
  ] });
  assert.equal(data.sourceCount, 3, 'retain source provenance');
  assert.equal(data.count, 1, 'visible count excludes ferry route records');
  assert.equal([...data.minor.tiles.values()].reduce((n, tile) => n + tile.path.rings.length, 0), 1);
  assert.deepEqual(Array.from(data.labels, (label) => label.text), ['FERRY ST']);
  h.setRoads(data.records);
  h.map.search('belford');
  assert.equal(h.map.searchPath, null);
  h.map.search('ferry st');
  assert.ok(h.map.searchPath);
});
