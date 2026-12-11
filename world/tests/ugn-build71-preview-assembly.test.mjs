import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstat, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import test from 'node:test';
import {assemblePreview, moduleSpecifiers, readAndValidateInputs, validatePinnedThree} from '../tools/build71-geography-preview.mjs';
import {createOfflineTileReader} from '../js/survey-offline.mjs';
import {polygonOwner, tileAt} from '../js/nyc-survey.mjs';

const assetsRoot = process.env.BUILD71_ASSETS_ROOT;
const threeRoot = process.env.BUILD71_THREE_ROOT;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('missing and corrupted generated baseline sources stop assembly', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'build71-invalid-assets-'));
  try {
    await assert.rejects(readAndValidateInputs(temporary), /Required source unavailable: js\/citywide-streets/);
    const filename = path.join(temporary, 'baseline-71-clean/js/citywide-streets.json.gz');
    await mkdir(path.dirname(filename), {recursive: true});
    // Correct length cannot hide a substituted HTML page or an invalid gzip.
    await writeFile(filename, Buffer.alloc(4070654, 60));
    await assert.rejects(readAndValidateInputs(temporary), /SHA256/);
  } finally { await rm(temporary, {recursive: true, force: true}); }
});

test('assembly requires an explicit pinned engine checkout', async () => {
  await assert.rejects(assemblePreview({assetsRoot: '/unused', output: '/unused', revision: 'working-tree'}), /--three-root/);
});

test('assembled preview loads every enriched tile through the browser offline reader', {skip: (!assetsRoot || !threeRoot) && 'Set BUILD71_ASSETS_ROOT and BUILD71_THREE_ROOT to pinned inputs'}, async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'build71-preview-assembly-'));
  const output = path.join(temporary, 'preview');
  try {
    const result = await assemblePreview({assetsRoot, threeRoot, output, revision: 'working-tree'});
    assert.equal(result.generatedTiles, 183);
    assert.equal(result.measuredBuildings, 17506);
    const base = pathToFileURL(path.join(output, 'js/survey-tiles/'));
    const manifestBytes = await readFile(new URL('manifest.json', base));
    const manifest = JSON.parse(manifestBytes);
    let requests = 0;
    const reader = createOfflineTileReader({base, fetcher: async url => {
      requests++;
      try { return new Response(await readFile(url)); }
      catch (error) { if (error.code === 'ENOENT') return new Response('', {status: 404}); throw error; }
    }});
    let measured = 0, footprints = 0, streets = 0;
    const ids = new Set();
    for (const [id, entry] of Object.entries(manifest.tiles)) {
      const bounds = entry.bounds;
      const tile = tileAt((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2);
      assert.equal(tile.id, id);
      const raw = await reader(tile);
      assert.equal(raw.source, 'offline');
      assert.equal(raw.dataSource.missingHeightFootprintsRetained, true);
      assert.equal(raw.dataSource.sha256, entry.sha256);
      measured += raw.buildings.length; streets += raw.streets.length;
      for (const record of raw.missingHeightFootprints) {
        assert.equal(record.height, null);
        assert.equal(record.sourceHeight, 0);
        assert.equal(record.sourceCrs, 'EPSG:4326');
        assert.ok(record.geometry.coordinates.length);
        record.polygons.forEach(polygon => assert.equal(polygonOwner(polygon), tile.id));
        assert.ok(!ids.has(String(record.sourceId))); ids.add(String(record.sourceId));
        footprints++;
      }
    }
    assert.equal(requests, 184, 'one manifest and exactly one request per tile');
    assert.equal(measured, 17506); assert.equal(streets, 6090); assert.equal(footprints, 101);
    const supplement = JSON.parse(await readFile(new URL('missing-height-footprints.geojson', base)));
    assert.equal(supplement.features.length, 105);
    supplement.features.forEach(feature => assert.equal(feature.properties.HEIGHTROOF, 0));
    const report = JSON.parse(await readFile(path.join(output, 'preview-verification.json')));
    const engine = report.sources.threeEngine;
    assert.equal(engine.commit, '1d3772857eb8970ce24b3757980c5e9d46c0d6ff');
    assert.equal(engine.license, 'MIT');
    assert.equal(engine.files.length, 23, '22 exact runtime modules and the MIT license');
    const engineFiles = new Set(engine.files.map(file => file.path));
    for (const file of engine.files) {
      const bytes = await readFile(path.join(output, 'vendor/three', file.path));
      assert.equal(digest(bytes), file.sha256);
      if (file.path.endsWith('.js')) for (const specifier of moduleSpecifiers(bytes.toString())) {
        let resolved;
        if (specifier === 'three' || specifier === 'three/webgpu') resolved = 'build/three.webgpu.js';
        else if (specifier === 'three/tsl') resolved = 'build/three.tsl.js';
        else if (specifier.startsWith('three/addons/')) resolved = 'examples/jsm/' + specifier.slice('three/addons/'.length);
        else { assert.ok(specifier.startsWith('.'), 'no remaining external addon dependency'); resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file.path), specifier)); }
        assert.ok(engineFiles.has(resolved), 'every engine dependency was copied: ' + resolved);
      }
    }
    const sourceIndex = await readFile(new URL('../index.html', import.meta.url), 'utf8');
    const assembledIndex = await readFile(path.join(output, 'index.html'), 'utf8');
    const cdnPrefix = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@' + engine.commit + '/';
    assert.equal(assembledIndex, sourceIndex.replaceAll(cdnPrefix, './vendor/three/'), 'only fixed import-map CDN prefix changed');
    const pin = JSON.parse(await readFile(new URL('../tools/data/build71-geography/sources.json', import.meta.url))).threeEngine;
    await assert.rejects(validatePinnedThree(fileURLToPath(new URL('../..', import.meta.url)), pin), /exact Build 71 Three revision/);
    assert.equal(report.citywideStreets.records, 119135);
    assert.equal(report.terrain.validSamples, 1536 * 1536);
    assert.equal(report.verification.browserRendering, 'not-run');
    assert.equal(report.coverage.recoveredFootprintsBeyondPresentOwnerTiles, 4);
    for (const item of report.files) {
      const bytes = await readFile(path.join(output, item.path));
      assert.equal(bytes.length, item.bytes); assert.equal(digest(bytes), item.sha256);
    }
    const emptyId = manifest.emptyTiles[0];
    const [, ix, iz] = emptyId.split('-').map(Number);
    const empty = tileAt(-74.27 + ix * .004 + .002, 40.49 + iz * .003 + .0015);
    await assert.rejects(reader(empty), error => error.code === 'EMPTY_TILE');

    await assemblePreview({assetsRoot, threeRoot, output, revision: 'working-tree'});
    assert.equal(digest(await readFile(new URL('manifest.json', base))), digest(manifestBytes), 'repeat assembly preserves deterministic payload hashes and manifest');
    // Source assets still validate after both output replacements.
    await readAndValidateInputs(assetsRoot);
    const unrelated = path.join(temporary, 'unrelated');
    await mkdir(unrelated); await writeFile(path.join(unrelated, 'keep.txt'), 'keep');
    await assert.rejects(assemblePreview({assetsRoot, threeRoot, output: unrelated, revision: 'working-tree'}), /Refusing to replace output/);
    assert.equal(await readFile(path.join(unrelated, 'keep.txt'), 'utf8'), 'keep');
    const forbiddenParent = path.join(assetsRoot, 'assembler-must-not-create-this');
    await assert.rejects(assemblePreview({assetsRoot, threeRoot, output: path.join(forbiddenParent, 'preview'), revision: 'working-tree'}), /outside source repository and asset tree/);
    await assert.rejects(lstat(forbiddenParent), error => error.code === 'ENOENT');
  } finally { await rm(temporary, {recursive: true, force: true}); }
});
