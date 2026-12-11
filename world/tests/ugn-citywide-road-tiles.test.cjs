const test = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {gzipSync} = require('node:zlib');

const root = path.resolve(__dirname, '../tools/data/build71-geography');
let deps;
function dependencies() {
  return deps ||= Promise.all([import('../tools/build-citywide-road-tiles.mjs'),
    import('../js/nyc-survey.mjs'), import('../js/survey-offline.mjs')])
    .then(([builder, geo, offline]) => ({...builder, ...geo, ...offline}));
}
const length = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const roadLength = road => road.points.slice(1).reduce((total, b, i) => total + length(road.points[i], b), 0);
const allRoadLength = tiles => [...tiles.values()].reduce((total, entry) =>
  total + entry.raw.streets.reduce((n, road) => n + roadLength(road), 0), 0);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function sourceRecord(geo, points, sourceId = 701, extra = {}) {
  const values = {physicalId: 902, name: 'RECORDED ROAD', width: 12.192, roadType: 1, fromLevel: 13, toLevel: 13, ...extra};
  return [sourceId, values.physicalId, values.name, values.width, values.roadType, values.fromLevel,
    values.toLevel, points.flatMap(([lon, lat]) => {const p = geo.toWorld(lon, lat); return [p.x, p.z];})];
}

test('long roads are clipped into every crossed canonical cell with their identity and recorded width intact', async () => {
  const d = await dependencies(), anchor = d.tileAt(-73.9435, 40.747);
  const y = anchor.center[1], start = [anchor.bounds[0] + .0003, y], end = [anchor.bounds[0] + .0197, y];
  const source = sourceRecord(d, [start, end]), result = d.partitionRoadRecords([source]);
  assert.equal(result.tiles.size, 5, 'a long segment must not be assigned only to its midpoint tile');
  assert.equal(result.counts.retainedSourceSegments, 1);
  assert.equal(result.counts.clippedSegments, 5);
  assert.equal(result.counts.outsideGridSegments, 0);
  assert.ok(Math.abs(allRoadLength(result.tiles) - length(d.toWorld(...start), d.toWorld(...end))) < 1e-6);
  for (const [id, {tile, raw}] of result.tiles) {
    assert.equal(d.tileAt(...tile.center).id, id);
    assert.equal(raw.coverage, 'roads-only');
    assert.equal(raw.buildingCoverage, 'not-included');
    assert.deepEqual(raw.buildings, []);
    assert.deepEqual(raw.sourceCounts, {buildings: 0, streets: 1, canonicalStreets: 1});
    assert.equal(raw.streets[0].sourceId, 701);
    assert.equal(raw.streets[0].id, 902);
    assert.equal(raw.streets[0].name, 'RECORDED ROAD');
    assert.equal(raw.streets[0].width, 12.192);
    assert.deepEqual(raw.streets[0].levels, [13, 13]);
    assert.equal(raw.streets[0].direction, null, 'the compact source supplies no traffic direction');
    d.validateTilePayload({version: 1, id, bounds: tile.bounds, raw}, tile);
    const owned = d.ownedTileData(raw, tile);
    assert.ok(Math.abs(owned.streets.reduce((n, road) => n + roadLength(road), 0) - roadLength(raw.streets[0])) < 1e-6,
      'production ownership pass preserves already clipped geometry');
  }
});

test('a road exactly on a shared edge belongs only to its east or north neighbor', async () => {
  const d = await dependencies(), tile = d.tileAt(-73.9435, 40.747);
  for (const [points, expected] of [
    [[[tile.bounds[2], tile.center[1] - .001], [tile.bounds[2], tile.center[1] + .001]],
      d.tileAt(tile.bounds[2] + .0001, tile.center[1]).id],
    [[[tile.center[0] - .001, tile.bounds[3]], [tile.center[0] + .001, tile.bounds[3]]],
      d.tileAt(tile.center[0], tile.bounds[3] + .0001).id]
  ]) {
    const result = d.partitionRoadRecords([sourceRecord(d, points)]);
    assert.deepEqual([...result.tiles].filter(([, entry]) => entry.raw.streets.length).map(([id]) => id), [expected]);
    assert.equal(result.tiles.size, 2, 'the width ribbon must also be available to the other side of the shared edge');
    assert.ok([...result.tiles.values()].every(entry => entry.raw.surfaceStreets.length === 1));
    assert.ok(Math.abs(result.counts.sourceLengthMetres - result.counts.retainedLengthMetres) < 1e-6);
  }
});

test('width-only neighbor cells retain original line geometry without extrapolating source ends', async () => {
  const d = await dependencies(), tile = d.tileAt(-73.9435, 40.747), east = tile.bounds[2];
  const points = [[east + .00003, tile.center[1] - .001], [east + .00003, tile.center[1] + .001]];
  const result = d.partitionRoadRecords([sourceRecord(d, points)]), left = result.tiles.get(tile.id);
  assert.ok(left, 'the recorded road width reaches the cell whose centerline it does not enter');
  assert.equal(left.raw.streets.length, 0);
  assert.equal(left.raw.surfaceStreets.length, 1);
  assert.deepEqual(left.raw.sourceCounts, {buildings: 0, streets: 1, canonicalStreets: 0});
  assert.equal(result.counts.centerlineTiles, 1);
  assert.equal(result.counts.surfaceOnlyTiles, 1);
  const a = d.toWorld(...points[0]), b = d.toWorld(...points[1]), dx = b.x-a.x, dz = b.z-a.z, squared = dx*dx+dz*dz;
  for (const {raw} of result.tiles.values()) for (const road of raw.surfaceStreets) for (const p of road.points) {
    const fraction = ((p.x-a.x)*dx+(p.z-a.z)*dz)/squared;
    assert.ok(fraction >= -1e-10 && fraction <= 1+1e-10, 'surface endpoints stay between recorded source endpoints');
    assert.ok(Math.abs((p.x-a.x)*dz-(p.z-a.z)*dx)/Math.sqrt(squared) < 1e-6,
      'surface endpoints remain on the recorded line');
  }
  const outsideWidth = d.partitionRoadRecords([sourceRecord(d,
    [[east + .0003, tile.center[1] - .001], [east + .0003, tile.center[1] + .001]])]);
  assert.equal(outsideWidth.tiles.has(tile.id), false, 'a nearby centerline whose ribbon does not reach the tile is excluded');
});

test('diagonal crossings and tile reentry never connect disjoint road pieces across absent cells', async () => {
  const d = await dependencies(), tile = d.tileAt(-73.9435, 40.747), [x, y] = tile.center;
  const record = sourceRecord(d, [[x, y - .0007], [x + .008, y], [x, y + .0007]]);
  const result = d.partitionRoadRecords([record]);
  assert.ok(result.tiles.size >= 3);
  assert.equal(result.tiles.get(tile.id).raw.streets.length, 2, 'leaving and reentering must produce separate pieces');
  for (const {tile: owner, raw} of result.tiles.values()) for (const road of raw.streets) {
    for (const point of road.points) {
      const [lon, lat] = d.toLonLat(point.x, point.z);
      assert.ok(lon >= owner.bounds[0] - 1e-10 && lon <= owner.bounds[2] + 1e-10);
      assert.ok(lat >= owner.bounds[1] - 1e-10 && lat <= owner.bounds[3] + 1e-10);
    }
  }
  assert.ok(Math.abs(allRoadLength(result.tiles) - result.counts.sourceLengthMetres) < 1e-6);
  const repeat = d.partitionRoadRecords([record]);
  assert.equal(JSON.stringify([...result.tiles]), JSON.stringify([...repeat.tiles]), 'same inputs produce identical tile bytes');
});

test('segments outside loadable grid cells, partial crossings and degenerate points are accounted separately', async () => {
  const d = await dependencies();
  const result = d.partitionRoadRecords([
    sourceRecord(d, [[-74.28, 40.7], [-74.26, 40.7]], 1),
    sourceRecord(d, [[-74.29, 40.7], [-74.28, 40.7]], 2),
    sourceRecord(d, [[-73.95, 40.9185], [-73.95, 40.9195]], 3),
    sourceRecord(d, [[-73.95, 40.7], [-73.95, 40.7]], 4)
  ]);
  assert.equal(result.counts.sourceSegments, 4);
  assert.equal(result.counts.zeroLengthSegments, 1);
  assert.equal(result.counts.retainedSourceSegments, 2);
  assert.equal(result.counts.outsideGridSegments, 1);
  assert.equal(result.counts.partiallyOutsideGridSegments, 2);
  assert.ok(result.counts.outsideGridLengthMetres > 1000);
  assert.ok(Math.abs(result.counts.sourceLengthMetres - result.counts.retainedLengthMetres - result.counts.outsideGridLengthMetres) < 1e-6);
  for (const {tile} of result.tiles.values()) assert.equal(d.tileAt(...tile.center).id, tile.id);
});

test('multipart source identity is retained while each tile counts distinct source records once', async () => {
  const d = await dependencies(), tile = d.tileAt(-73.9435, 40.747), [x, y] = tile.center;
  const result = d.partitionRoadRecords([
    sourceRecord(d, [[x - .001, y - .0005], [x + .001, y - .0005]], 42),
    sourceRecord(d, [[x - .001, y + .0005], [x + .001, y + .0005]], 42)
  ]);
  assert.equal(result.counts.sourceRecords, 2);
  assert.equal(result.counts.sourceFeatures, 1);
  assert.equal(result.tiles.get(tile.id).raw.sourceCounts.streets, 1);
  assert.equal(result.tiles.get(tile.id).raw.streets.length, 2);
});

test('unknown grades, elevated roads, ferries, fabricated widths and invalid coordinates are rejected', async () => {
  const d = await dependencies(), points = [[-73.945, 40.747], [-73.941, 40.747]];
  for (const extra of [{roadType: 14}, {roadType: 3}, {fromLevel: 17}, {toLevel: 9},
    {fromLevel: null}, {width: null}, {width: 0}, {width: 81}, {physicalId: ''}]) {
    assert.throws(() => d.partitionRoadRecords([sourceRecord(d, points, 701, extra)]));
  }
  for (const flat of [[NaN, 0, 3, 4], [1, 2, 3], [1, 2, Infinity, 4]]) {
    const record = sourceRecord(d, points); record[7] = flat;
    assert.throws(() => d.partitionRoadRecords([record]), /coordinates/);
  }
  assert.throws(() => d.partitionRoadRecords([sourceRecord(d, [[-77, 40.7], [-76, 40.7]])]), /bounds/);
});

test('pinned source checks reject changed bytes, decoded hashes, source identities and selection policies', async () => {
  const d = await dependencies();
  const [bytes, metadataBytes] = await Promise.all([
    readFile(path.join(root, 'citywide-road-source/road-surface.json.gz')),
    readFile(path.join(root, 'citywide-road-source.json'))
  ]);
  const metadata = JSON.parse(metadataBytes), payload = d.validateRoadSurfaceBytes(bytes, metadata);
  const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 50] ^= 1;
  assert.throws(() => d.validateRoadSurfaceBytes(corrupt, metadata), /compressed road source SHA256/);
  assert.throws(() => d.validateRoadSurfaceBytes(bytes.subarray(1), metadata), /compressed road source bytes/);
  assert.throws(() => d.validateRoadSurfaceBytes(bytes, {...metadata, decodedSHA256: '0'.repeat(64)}), /decoded road source SHA256/);
  const sourceIdentity = structuredClone(metadata); sourceIdentity.source.sha256 = '0'.repeat(64);
  assert.throws(() => d.validateRoadSurfaceBytes(bytes, sourceIdentity), /archived source identity/);
  const policy = structuredClone(metadata); policy.policy.fromLevel = 0;
  assert.throws(() => d.validateRoadSurfaceBytes(bytes, policy), /selection policy/);
  const changed = {...payload, policy: {...payload.policy, fromLevel: 0}};
  const decoded = Buffer.from(JSON.stringify(changed) + '\n'), compressed = gzipSync(decoded, {mtime: 0});
  const adjustedMetadata = {...metadata, bytes: compressed.length, sha256: hash(compressed),
    decodedBytes: decoded.length, decodedSHA256: hash(decoded)};
  assert.throws(() => d.validateRoadSurfaceBytes(compressed, adjustedMetadata), /payload source policy/,
    'recomputing byte hashes cannot change the reviewed source selection policy');
});

test('the complete pinned 96,678-road source preserves 6,715 centerline cells and source length while adding surface halos', async () => {
  const d = await dependencies(), {tiles, report} = await d.buildCitywideRoadTiles();
  assert.equal(report.source.sha256, 'dd4f25526d452ab30b71c6770582a2a8d657584ac6704e0b20562ec5fdd3f546');
  assert.equal(report.counts.sourceRecords, 96678);
  assert.equal(report.counts.sourceFeatures, 96678);
  assert.equal(report.counts.sourcePoints, 296567);
  assert.equal(report.counts.sourceSegments, 199889);
  assert.equal(report.counts.zeroLengthSegments, 3458);
  assert.equal(report.counts.retainedSourceSegments, 196431);
  assert.equal(report.counts.clippedSegments, 234740);
  assert.equal(report.counts.clippedStreetLines, 134987);
  assert.equal(report.counts.centerlineTiles, 6715);
  assert.equal(tiles.size, report.counts.centerlineTiles + report.counts.surfaceOnlyTiles);
  assert.equal(tiles.size, 6747);
  assert.equal(report.counts.surfaceOnlyTiles, 32);
  assert.equal(report.counts.surfaceSourceFeatures, 96678);
  assert.equal(report.counts.surfaceClippedSegments, 245679);
  assert.equal(report.counts.surfaceStreetLines, 141379);
  assert.equal(report.counts.outsideGridSegments, 0);
  assert.equal(report.counts.partiallyOutsideGridSegments, 0);
  assert.equal(report.counts.outsideGridLengthMetres, 0);
  assert.ok(Math.abs(report.counts.sourceLengthMetres - report.counts.retainedLengthMetres) < 1e-5);
  const identities = new Set();
  for (const [id, {tile, raw}] of tiles) {
    assert.equal(d.tileAt(...tile.center).id, id);
    assert.equal(raw.buildings.length, 0);
    assert.equal(raw.missingHeightFootprints.length, 0);
    const ids = new Set(), canonicalIds = new Set();
    for (const road of raw.streets) {
      identities.add(road.sourceId); ids.add(road.sourceId); canonicalIds.add(road.sourceId);
      assert.equal(road.roadType, 1);
      assert.deepEqual(road.levels, [13, 13]);
      assert.ok(road.width >= 2 && road.width <= 80);
    }
    assert.equal(raw.sourceCounts.canonicalStreets, canonicalIds.size);
    for (const road of raw.surfaceStreets) {
      ids.add(road.sourceId); assert.equal(road.roadType, 1); assert.deepEqual(road.levels, [13, 13]);
      assert.ok(road.width >= 2 && road.width <= 80);
    }
    assert.equal(raw.sourceCounts.streets, ids.size);
  }
  assert.equal(identities.size, 96678);
});
