const test = require('node:test');
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');

const mod = () => import('../js/nyc-survey.mjs');
const readerMod = () => import('../js/survey-offline.mjs');
const jsonResponse = value => new Response(JSON.stringify(value), {headers: {'Content-Type': 'application/json'}});

async function fixture(pilot = 'queens') {
  const {PILOTS, tileAt, toWorld} = await mod();
  const tile = tileAt(...PILOTS[pilot].center);
  const [lon, lat] = tile.center;
  const outer = [[lon, lat], [lon + .0001, lat], [lon, lat + .0001]].map(p => toWorld(...p));
  const raw = {
    bounds: tile.bounds, center: tile.center,
    buildings: [{id: 41, sourceId: 41, height: 12, polygons: [{outer, holes: []}]}],
    streets: [{id: 91, points: [toWorld(lon - .0001, lat), toWorld(lon + .0001, lat)], width: 9, levels: [0, 0]}],
    sourceCounts: {buildings: 1, streets: 1}, missingHeights: 0
  };
  return {tile, raw};
}

function archive(tile, raw) {
  const decoded = Buffer.from(JSON.stringify({version: 1, id: tile.id, bounds: tile.bounds, raw}));
  const bytes = gzipSync(decoded);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const entry = {bounds: tile.bounds, file: tile.id + '-' + sha256.slice(0, 16) + '.json.gz', sha256, bytes: bytes.length, decodedBytes: decoded.length};
  return {bytes, entry, manifest: {version: 1, scope: 'test bounded area', tiles: {[tile.id]: entry}}};
}

function sourceFetch({manifest, bytes, manifestStatus = 200, tileStatus = 200, live = false, pilot = 'queens'}) {
  const calls = [];
  const fetcher = async input => {
    const url = new URL(input);
    calls.push(url);
    if (url.pathname.endsWith('/manifest.json')) return manifestStatus === 200 ? jsonResponse(manifest) : new Response(null, {status: manifestStatus});
    if (url.pathname.endsWith('.json.gz')) return tileStatus === 200 ? new Response(bytes) : new Response(null, {status: tileStatus});
    if (!live) throw Error('Unexpected live GIS request: ' + url.href);
    const {PILOTS} = await mod();
    const [lon, lat] = PILOTS[pilot].center;
    const buildings = url.pathname.includes('/NYC_Building_Footprint/');
    if (url.searchParams.has('returnIdsOnly')) return jsonResponse({objectIds: [buildings ? 41 : 91]});
    const geometry = buildings ? {type: 'Polygon', coordinates: [[[lon, lat], [lon + .0001, lat], [lon, lat + .0001], [lon, lat]]]} :
      {type: 'LineString', coordinates: [[lon - .0001, lat], [lon + .0001, lat]]};
    const properties = buildings ? {FID: 41, HEIGHTROOF: 40, GROUNDELEV: 5} : {OBJECTID: 91, PHYSICALID: 91, ST_WIDTH: 30, FRM_LVL_CO: 0, TO_LVL_CO: 0};
    return jsonResponse({type: 'FeatureCollection', features: [{properties, geometry}]});
  };
  return {fetcher, calls};
}

test('Build 71 tile adapter consumes hash-verified stored geography without live requests', async () => {
  const {tile, raw} = await fixture();
  const a = archive(tile, raw), source = sourceFetch(a);
  const {loadTile} = await mod();
  const data = await loadTile(tile, source.fetcher);
  assert.equal(data.source, 'offline');
  assert.equal(data.dataSource.tileId, tile.id);
  assert.equal(data.dataSource.sha256, a.entry.sha256);
  assert.equal(data.dataSource.missingHeightFootprintsRetained, false);
  assert.deepEqual(data.buildings, raw.buildings);
  assert.equal(source.calls.length, 2);
});

test('all four outer-borough named pilots resolve the existing global grid without changing Manhattan', async () => {
  const {loadPilot, PILOTS} = await mod();
  for (const name of ['brooklyn', 'queens', 'bronx', 'staten']) {
    const {tile, raw} = await fixture(name), source = sourceFetch(archive(tile, raw));
    const result = await loadPilot(name, source.fetcher);
    assert.equal(result.pilot, name);
    assert.equal(result.source, 'offline');
    assert.deepEqual(result.requestedCenter, PILOTS[name].center);
    assert.deepEqual(result.center, tile.center);
    assert.deepEqual(result.bounds, tile.bounds);
    assert.equal(source.calls.length, 2);
  }
});

test('Manhattan named pilot preserves its original live query and bounds', async () => {
  const {loadPilot, PILOTS} = await mod();
  const source = sourceFetch({live: true, pilot: 'manhattan'});
  const result = await loadPilot('manhattan', source.fetcher);
  assert.equal(result.source, 'live');
  assert.deepEqual(result.bounds, PILOTS.manhattan.bounds);
  assert.deepEqual(result.center, PILOTS.manhattan.center);
  assert.equal(source.calls.length, 4);
  assert.ok(source.calls.every(url => url.protocol === 'https:' && !url.href.includes('survey-tiles')));
  assert.ok(source.calls.filter(url => url.searchParams.has('returnIdsOnly')).every(url => url.searchParams.get('geometry') === PILOTS.manhattan.bounds.join(',')));
});

test('absent manifest, absent grid entry, and absent payload permit explicit live fallback', async () => {
  const {tile, raw} = await fixture();
  const {loadTile} = await mod();
  for (const mode of ['manifest', 'entry', 'file']) {
    const a = archive(tile, raw);
    if (mode === 'entry') a.manifest.tiles = {};
    const source = sourceFetch({...a, live: true, manifestStatus: mode === 'manifest' ? 404 : 200, tileStatus: mode === 'file' ? 410 : 200});
    const result = await loadTile(tile, source.fetcher);
    assert.equal(result.source, 'live');
    assert.equal(result.dataSource.tileId, tile.id);
    assert.equal(result.dataSource.missingHeightFootprintsRetained, true);
    assert.equal(source.calls.filter(url => url.searchParams.has('returnIdsOnly')).length, 2);
  }
});

test('unpackaged named pilot retains its original bounds in live fallback', async () => {
  const {loadPilot, PILOTS} = await mod();
  const source = sourceFetch({manifest: {version: 1, tiles: {}}, live: true});
  const result = await loadPilot('queens', source.fetcher);
  assert.equal(result.source, 'live');
  assert.deepEqual(result.bounds, PILOTS.queens.bounds);
  assert.deepEqual(result.center, PILOTS.queens.center);
});

test('corrupt compressed bytes are rejected without masking the error with live geography', async () => {
  const {tile, raw} = await fixture(), a = archive(tile, raw);
  a.bytes = Buffer.from(a.bytes);
  a.bytes[a.bytes.length - 1] ^= 1;
  const source = sourceFetch({...a, live: true});
  await assert.rejects((await mod()).loadTile(tile, source.fetcher), /checksum mismatch/);
  assert.equal(source.calls.length, 2);
});

test('a correctly hashed payload with a shifted center cannot move the stored geography', async () => {
  const {tile, raw} = await fixture();
  raw.center = [raw.center[0] + .004, raw.center[1]];
  const source = sourceFetch(archive(tile, raw));
  await assert.rejects((await mod()).loadTile(tile, source.fetcher), /Malformed offline tile/);
});

test('stored identity and declared expanded size are checked independently of the compressed checksum', async () => {
  const {tile, raw} = await fixture();
  const {createOfflineTileReader} = await readerMod();
  for (const mode of ['bounds', 'size']) {
    const a = archive(tile, raw);
    if (mode === 'bounds') a.entry.bounds = [tile.bounds[0] + .004, ...tile.bounds.slice(1)];
    else a.entry.decodedBytes--;
    const source = sourceFetch(a);
    await assert.rejects(createOfflineTileReader({fetcher: source.fetcher})(tile), mode === 'bounds' ? /metadata/ : /decoded size/);
  }
});

test('server failures and reported source failures do not fall through to live data', async () => {
  const {tile, raw} = await fixture(), {loadTile} = await mod();
  for (const mode of ['manifest-500', 'file-503', 'failed-source', 'empty', 'unrenderable']) {
    const a = archive(tile, raw);
    if (mode === 'failed-source') a.manifest = {version: 1, tiles: {}, failures: {[tile.id]: 'upstream timeout'}};
    if (mode === 'empty') a.manifest = {version: 1, tiles: {}, emptyTiles: [tile.id]};
    if (mode === 'unrenderable') a.manifest = {version: 1, tiles: {}, unrenderableTiles: {[tile.id]: {}}};
    const source = sourceFetch({...a, live: true, manifestStatus: mode === 'manifest-500' ? 500 : 200, tileStatus: mode === 'file-503' ? 503 : 200});
    await assert.rejects(loadTile(tile, source.fetcher));
    assert.ok(source.calls.every(url => !url.searchParams.has('returnIdsOnly')));
  }
});

test('concurrent requests share one immutable tile read and injected data sources remain isolated', async () => {
  const {tile, raw} = await fixture(), {loadTile} = await mod();
  const first = sourceFetch(archive(tile, raw));
  const [a, b] = await Promise.all([loadTile(tile, first.fetcher), loadTile(tile, first.fetcher)]);
  assert.strictEqual(a, b);
  assert.equal(first.calls.length, 2);
  raw.buildings[0].height = 24;
  const second = sourceFetch(archive(tile, raw));
  assert.equal((await loadTile(tile, second.fetcher)).buildings[0].height, 24);
  assert.equal(a.buildings[0].height, 12);
});

test('forged tile bounds are rejected before any network request', async () => {
  const {tile} = await fixture();
  const forged = {...tile, bounds: [...tile.bounds]};
  forged.bounds[0] += .004;
  await assert.rejects((await mod()).loadTile(forged, async () => { throw Error('Network should not run'); }), /Invalid survey grid tile/);
});

test('missing or nonpositive height preserves source footprint and holes without fabricating 3D height', async () => {
  const {normalizeBuildings, ownedTileData, toLonLat} = await mod();
  const {tile, raw} = await fixture();
  const coords = raw.buildings[0].polygons[0].outer.map(p => toLonLat(p.x, p.z));
  coords.push(coords[0]);
  const geometry = {type: 'Polygon', coordinates: [coords]};
  const result = normalizeBuildings([null, 0, -10].map((height, i) => ({properties: {FID: i + 1, BIN: 100 + i, DOITT_ID: 200 + i, HEIGHTROOF: height, GROUNDELEV: 20}, geometry})));
  assert.equal(result.buildings.length, 0);
  assert.equal(result.missingHeights, 3);
  assert.equal(result.missingHeightFootprints.length, 3);
  for (const record of result.missingHeightFootprints) {
    assert.equal(record.height, null);
    assert.equal(record.groundElevation, 6.096);
    assert.deepEqual(record.geometry, geometry);
    assert.equal(record.polygons[0].outer.length, 3);
    assert.equal(record.sourceCrs, 'EPSG:4326');
  }
  assert.equal(result.missingHeightRecords[0].footprintRetained, true);
  assert.equal(ownedTileData({...result, streets: []}, tile).missingHeightFootprints.length, 3);
});

test('recovered missing-height shapes in either metadata list have one deterministic owner', async () => {
  const {tileAt, toWorld, ownedTileData} = await mod();
  const a = tileAt(-73.985, 40.691), b = tileAt(a.center[0] + .004, a.center[1]);
  const edge = a.bounds[2], lat = a.center[1];
  const polygon = {outer: [[edge - .0001, lat], [edge + .0001, lat], [edge + .0001, lat + .0001]].map(p => toWorld(...p)), holes: []};
  const footprint = {sourceId: 125, height: null, polygons: [polygon]};
  const data = {buildings: [], streets: [], missingHeightFootprints: [footprint], missingHeightRecords: [footprint, {sourceId: 126, reason: 'historical-id-only'}]};
  const ownedA = ownedTileData(data, a), ownedB = ownedTileData(data, b);
  assert.equal(ownedA.missingHeightFootprints.length, 1);
  assert.equal(ownedB.missingHeightFootprints.length, 0);
  assert.equal(ownedA.missingHeightRecords.filter(r => r.polygons).length, 1);
  assert.equal(ownedB.missingHeightRecords.filter(r => r.polygons).length, 0);
  assert.equal(ownedB.missingHeightRecords[0].sourceId, 126);
});
