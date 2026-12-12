import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {tileAt, toWorld, PILOTS} from '../js/nyc-survey.mjs';
import {TILE_MAX_DECODED} from '../js/survey-offline.mjs';
import {validateQueensGis} from '../tools/ugn-queens-validate-gis.mjs';

function payload(tile, id) {
  const [lon, lat] = tile.center;
  return {version: 1, id: tile.id, bounds: tile.bounds,
    raw: {bounds: tile.bounds, center: tile.center, sourceCounts: {buildings: 1, streets: 1},
      missingHeights: 0, missingHeightRecords: [],
      buildings: [{id, sourceId: id, bin: id + 1000, height: 12, groundElevation: 3,
        polygons: [{outer: [[lon, lat], [lon + .0001, lat], [lon, lat + .0001]].map(p => toWorld(...p)), holes: []}]}],
      streets: [{id: id + 100, sourceId: id + 100, levels: [0, 0],
        points: [toWorld(lon, lat), toWorld(lon + .0002, lat)]}]}};
}

async function fixture(t, number = 1) {
  const dir = await mkdtemp(join(tmpdir(), 'queens-validation-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const center = tileAt(...PILOTS.queens.center), payloads = [];
  for (let i = 0; i < number; i++) payloads.push(payload(tileAt(center.center[0] + .004 * i, center.center[1]), i + 1));
  const f = {dir, payloads};
  f.write = async (change = () => {}) => {
    const tiles = {};
    for (const data of payloads) {
      const decoded = Buffer.from(JSON.stringify(data)), bytes = gzipSync(decoded);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const file = data.id + '-' + sha256.slice(0, 16) + '.json.gz';
      await writeFile(join(dir, file), bytes);
      tiles[data.id] = {file, sha256, bytes: bytes.length, decodedBytes: decoded.length, bounds: data.bounds,
        sourceCounts: data.raw.sourceCounts, renderableBuildings: data.raw.buildings.length,
        streetLines: data.raw.streets.length, missingHeights: data.raw.missingHeights,
        missingHeightRecords: data.raw.missingHeightRecords};
    }
    f.manifest = {version: 1, center: center.id, requestedTiles: payloads.length, generatedTiles: payloads.length,
      emptyTiles: [], unrenderableTiles: {}, failures: {}, tiles};
    change(f.manifest);
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(f.manifest));
  };
  await f.write();
  return f;
}

async function fails(f, pattern) {
  const report = await validateQueensGis(f.dir);
  assert.equal(report.status, 'failed');
  assert.match(report.errors.join('\n'), pattern);
  return report;
}

test('accepts real-format compressed tiles with explicit verification limits', async t => {
  const f = await fixture(t, 2), report = await validateQueensGis(f.dir);
  assert.equal(report.status, 'passed-with-limitations');
  assert.equal(report.checkedTiles, 2);
  assert.equal(report.buildingRecords, 2);
  assert.equal(report.streetLines, 2);
  assert.equal(report.uniqueMissingHeightBuildings, 0);
  assert.deepEqual(report.errors, []);
  assert.match(report.scope, /no independent geographic or gameplay verification/);
});

test('accepts a footprint crossing a boundary when its first vertex owns the tile', async t => {
  const f = await fixture(t), d = f.payloads[0], lat = d.raw.center[1], edge = d.bounds[2];
  d.raw.buildings[0].polygons[0].outer = [[edge - .0001, lat], [edge + .0001, lat], [edge + .0001, lat + .0001]].map(p => toWorld(...p));
  d.raw.streets[0].points[1] = toWorld(edge, lat);
  await f.write();
  assert.equal((await validateQueensGis(f.dir)).status, 'passed-with-limitations');
});

test('rejects wrong building tile ownership even when its checksum is valid', async t => {
  const f = await fixture(t), d = f.payloads[0];
  d.raw.buildings[0].polygons[0].outer[0] = toWorld(d.bounds[2] + .00001, d.raw.center[1]);
  await f.write();
  await fails(f, /belongs to another tile/);
});

test('rejects roads that were not clipped to geographic bounds', async t => {
  const f = await fixture(t), d = f.payloads[0];
  d.raw.streets[0].points[1] = toWorld(d.bounds[2] + .0001, d.raw.center[1]);
  await f.write();
  await fails(f, /outside clipped tile bounds/);
});

test('rejects zero-area building rings and zero-length street geometry', async t => {
  const f = await fixture(t), d = f.payloads[0];
  d.raw.buildings[0].polygons[0].outer.fill(d.raw.buildings[0].polygons[0].outer[0]);
  await f.write();
  await fails(f, /Degenerate building ring/);
  d.raw.buildings = [];
  d.raw.streets[0].points.fill(d.raw.streets[0].points[0]);
  await f.write();
  await fails(f, /Zero-length street/);
});

test('rejects nonfinite source geometry through the runtime payload validator', async t => {
  const f = await fixture(t);
  f.payloads[0].raw.buildings[0].polygons[0].outer[1].x = NaN;
  await f.write();
  await fails(f, /Invalid polygon/);
});

test('rejects manifest coordinates that contradict the canonical tile ID', async t => {
  const f = await fixture(t);
  await f.write(m => { const info = Object.values(m.tiles)[0]; info.bounds = info.bounds.map((v, i) => v + (i % 2 ? .003 : .004)); });
  await fails(f, /canonical grid cell/);
});

test('rejects a payload center inconsistent with its geographic cell', async t => {
  const f = await fixture(t);
  f.payloads[0].raw.center = [-74, 40.7];
  await f.write();
  await fails(f, /Malformed tile/);
});

test('rejects incomplete coverage and absent center tiles', async t => {
  const f = await fixture(t);
  await f.write(m => { m.requestedTiles++; });
  await fails(f, /coverage incomplete/);
  await f.write(m => { m.center = 'grid-0-0'; });
  await fails(f, /Center tile missing/);
});

test('rejects failed downloads even when generated counts look complete', async t => {
  const f = await fixture(t);
  await f.write(m => { m.failures['grid-0-0'] = 'HTTP failure'; });
  await fails(f, /failed downloads/);
});

test('rejects unsupported manifest versions and malformed JSON without crashing', async t => {
  const f = await fixture(t);
  await f.write(m => { m.version = 999; });
  await fails(f, /Unsupported manifest version/);
  await writeFile(join(f.dir, 'manifest.json'), '{broken');
  await fails(f, /Manifest:/);
});

test('rejects artifact paths outside the content-addressed tile contract', async t => {
  const f = await fixture(t);
  await f.write(m => { Object.values(m.tiles)[0].file = '../private.json.gz'; });
  await fails(f, /artifact filename/);
});

test('rejects compressed and decoded byte count drift', async t => {
  const f = await fixture(t);
  await f.write(m => { Object.values(m.tiles)[0].bytes++; });
  await fails(f, /Compressed byte count mismatch/);
  await f.write(m => { Object.values(m.tiles)[0].decodedBytes++; });
  await fails(f, /Decoded byte count mismatch/);
});

test('bounds decompression before processing a payload larger than its budget', async t => {
  const f = await fixture(t);
  await f.write(m => { Object.values(m.tiles)[0].decodedBytes = 10; });
  await fails(f, /larger than|size|length/i);
  await f.write(m => { Object.values(m.tiles)[0].decodedBytes = TILE_MAX_DECODED + 1; });
  await fails(f, /byte budgets/);
});

test('rejects corrupted compressed bytes before decoding', async t => {
  const f = await fixture(t), meta = Object.values(f.manifest.tiles)[0];
  const bytes = await readFile(join(f.dir, meta.file));
  bytes[bytes.length - 1] ^= 1;
  await writeFile(join(f.dir, meta.file), bytes);
  await fails(f, /Checksum mismatch/);
});

test('rejects missing files while retaining a useful validation report', async t => {
  const f = await fixture(t), meta = Object.values(f.manifest.tiles)[0];
  await rm(join(f.dir, meta.file));
  await fails(f, /ENOENT/);
});

test('rejects metadata count drift and incomplete source identity', async t => {
  const f = await fixture(t);
  await f.write(m => { Object.values(m.tiles)[0].renderableBuildings++; });
  await fails(f, /feature count mismatch/);
  delete f.payloads[0].raw.buildings[0].sourceId;
  await f.write();
  await fails(f, /no source identity/);
});

test('counts the same unresolved source building once across neighboring queries', async t => {
  const f = await fixture(t, 2);
  for (const d of f.payloads) {
    d.raw.sourceCounts.buildings++;
    d.raw.missingHeights = 1;
    d.raw.missingHeightRecords = [{id: 77, sourceId: 777, bin: 4000777, reason: 'nonpositive-roof-height'}];
  }
  await f.write();
  const report = await validateQueensGis(f.dir);
  assert.deepEqual(report.errors, []);
  assert.equal(report.missingSourceHeights, 2);
  assert.equal(report.uniqueMissingHeightBuildings, 1);
  assert.match(report.warnings.join('\n'), /1 distinct source building heights missing/);
});

test('rejects a source building appearing as both missing-height and renderable', async t => {
  const f = await fixture(t), d = f.payloads[0];
  d.raw.sourceCounts.buildings++;
  d.raw.missingHeights = 1;
  d.raw.missingHeightRecords = [{id: 1, sourceId: 1, bin: 1001, reason: 'missing-roof-height'}];
  await f.write();
  await fails(f, /both missing-height and renderable/);
});

test('rejects missing-height count and source-identity conflicts', async t => {
  const f = await fixture(t, 2);
  for (const [i, d] of f.payloads.entries()) {
    d.raw.sourceCounts.buildings++;
    d.raw.missingHeights = 1;
    d.raw.missingHeightRecords = [{id: 77 + i, sourceId: 777, bin: 4000777, reason: 'missing-roof-height'}];
  }
  await f.write();
  await fails(f, /Conflicting missing-height source ID/);
  await f.write(m => { Object.values(m.tiles)[0].missingHeights = 2; });
  await fails(f, /Missing-height source records/);
});

test('accepts distinct owned parts of one multipart building across tiles', async t => {
  const f = await fixture(t, 2);
  f.payloads[1].raw.buildings[0].id = 1;
  f.payloads[1].raw.buildings[0].sourceId = 1;
  await f.write();
  const report = await validateQueensGis(f.dir);
  assert.deepEqual(report.errors, []);
  assert.equal(report.buildingRecords, 2);
  assert.equal(report.uniqueBuildingIds, 1);
  assert.equal(report.duplicateBuildingIds, 1);
});

test('rejects conflicting heights across multipart building records', async t => {
  const f = await fixture(t, 2);
  f.payloads[1].raw.buildings[0].id = 1;
  f.payloads[1].raw.buildings[0].sourceId = 1;
  f.payloads[1].raw.buildings[0].height++;
  await f.write();
  await fails(f, /Conflicting duplicate building/);
});

test('rejects duplicate building records within a single tile', async t => {
  const f = await fixture(t), d = f.payloads[0];
  d.raw.buildings.push(structuredClone(d.raw.buildings[0]));
  d.raw.sourceCounts.buildings++;
  await f.write();
  await fails(f, /Repeated building ID inside tile/);
});

test('CLI writes the failed report and exits nonzero for a corrupted artifact', async t => {
  const f = await fixture(t);
  await f.write(m => { m.requestedTiles++; });
  const cli = fileURLToPath(new URL('../tools/ugn-queens-validate-gis.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, f.dir], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stdout, /QUEENS_GIS_VALIDATION/);
  const report = JSON.parse(await readFile(join(f.dir, 'validation-report.json'), 'utf8'));
  assert.equal(report.status, 'failed');
  assert.match(report.errors.join('\n'), /coverage incomplete/);
});
