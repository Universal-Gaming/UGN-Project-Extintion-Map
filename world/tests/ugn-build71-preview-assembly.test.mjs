import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstat, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import test from 'node:test';
import {assemblePreview, moduleSpecifiers, readAndValidateInputs, validatePinnedThree, validateStartupCompatibility} from '../tools/build71-geography-preview.mjs';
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

test('startup compatibility preserves original provenance and rejects unreviewed source changes', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'build71-startup-compatibility-'));
  const worldRoot = path.join(temporary, 'world'), dataRoot = path.join(temporary, 'source');
  try {
    const sources = JSON.parse(await readFile(new URL('../tools/data/build71-geography/sources.json', import.meta.url)));
    const baseline = await readFile(new URL('../tools/data/build71-geography/baseline/main.js', import.meta.url));
    const before = "import * as THREE from 'three/webgpu';\n";
    const after = "import {startupFixture} from './ugn-wgsl-floats.mjs';\n" + before;
    const runtime = Buffer.from(baseline.toString().replace(before, after));
    const helper = Buffer.from('export const startupFixture = true;\n');
    const replacements = [{before, after}];
    const manifest = {schema: 1, kind: 'build71-startup-compatibility', finalized: true, target: 'js/main.js',
      baseCommit: sources.base71Commit, baseline: {file: 'baseline/main.js', bytes: baseline.length, sha256: digest(baseline)},
      runtime: {bytes: runtime.length, sha256: digest(runtime)}, helpers: [{path: 'js/ugn-wgsl-floats.mjs', bytes: helper.length, sha256: digest(helper)}],
      replacements, deltaSHA256: digest(Buffer.from(JSON.stringify(replacements) + '\n')), reason: 'Exercise exact startup compatibility provenance'};
    const writeManifest = value => writeFile(path.join(dataRoot, 'startup-compatibility.json'), JSON.stringify(value, null, 2) + '\n');
    await mkdir(path.join(worldRoot, 'js'), {recursive: true});
    await mkdir(path.join(dataRoot, 'baseline'), {recursive: true});
    await writeFile(path.join(dataRoot, 'baseline/main.js'), baseline);
    await writeFile(path.join(worldRoot, 'js/main.js'), runtime);
    await writeFile(path.join(worldRoot, 'js/ugn-wgsl-floats.mjs'), helper);
    await writeManifest(manifest);
    const validate = () => validateStartupCompatibility({sources, worldRoot, dataRoot});
    const result = await validate();
    assert.equal(result.report.baseline.sha256, sources.base71Anchors['js/main.js']);
    assert.equal(result.report.runtime.sha256, digest(runtime));
    assert.equal(result.report.delta.replacements, 1);
    assert.equal(Buffer.compare(result.baselineBytes, baseline), 0);

    await writeManifest({...manifest, finalized: false});
    await assert.rejects(validate(), /must be finalized/);
    await writeManifest({...manifest, target: 'js/buildings.js'});
    await assert.rejects(validate(), /main.js only/);
    await writeManifest({...manifest, helpers: [...manifest.helpers, {path: 'js/controllers.js', sha256: digest(helper), bytes: helper.length}]});
    await assert.rejects(validate(), /exactly the approved WGSL helper/);
    await writeManifest({...manifest, helpers: [{...manifest.helpers[0], path: 'js/controllers.js'}]});
    await assert.rejects(validate(), /only the approved WGSL helper/);

    const ambiguous = [{before: '\n', after: '\n\n'}];
    await writeManifest({...manifest, replacements: ambiguous, deltaSHA256: digest(Buffer.from(JSON.stringify(ambiguous) + '\n'))});
    await assert.rejects(validate(), /match exactly once/);
    await writeManifest({...manifest, deltaSHA256: '0'.repeat(64)});
    await assert.rejects(validate(), /delta checksum/);
    await writeManifest(manifest);
    const changedSources = structuredClone(sources);
    changedSources.base71Anchors['js/main.js'] = digest(runtime);
    await assert.rejects(validateStartupCompatibility({sources: changedSources, worldRoot, dataRoot}), /original main anchor must not be replaced/);

    const unreviewed = Buffer.concat([runtime, Buffer.from('// unreviewed edit\n')]);
    await writeFile(path.join(worldRoot, 'js/main.js'), unreviewed);
    await assert.rejects(validate(), /reviewed startup main byte count/);
    await writeManifest({...manifest, runtime: {bytes: unreviewed.length, sha256: digest(unreviewed)}});
    await assert.rejects(validate(), /reconstructs the entire corrected main exactly/);
    await writeFile(path.join(worldRoot, 'js/main.js'), runtime);
    await writeManifest(manifest);
    await writeFile(path.join(dataRoot, 'baseline/main.js'), Buffer.concat([baseline, Buffer.from('\n')]));
    await assert.rejects(validate(), /original Build 71 main snapshot byte count/);
    await writeFile(path.join(dataRoot, 'baseline/main.js'), baseline);
    await writeFile(path.join(worldRoot, 'js/ugn-wgsl-floats.mjs'), Buffer.alloc(helper.length));
    await assert.rejects(validate(), /reviewed WGSL startup helper SHA256/);
    await rm(path.join(worldRoot, 'js/ugn-wgsl-floats.mjs'));
    await assert.rejects(validate(), /Required source unavailable: reviewed WGSL startup helper/);
  } finally { await rm(temporary, {recursive: true, force: true}); }
});

test('assembled preview loads every enriched tile through the browser offline reader', {skip: (!assetsRoot || !threeRoot) && 'Set BUILD71_ASSETS_ROOT and BUILD71_THREE_ROOT to pinned inputs'}, async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'build71-preview-assembly-'));
  const output = path.join(temporary, 'preview');
  try {
    const result = await assemblePreview({assetsRoot, threeRoot, output, revision: 'working-tree'});
    assert.equal(result.detailedTiles, 183);
    assert.ok(result.roadOnlyTiles > 1000, 'measured streets extend beyond the four detailed clusters');
    assert.equal(result.generatedTiles, result.detailedTiles + result.roadOnlyTiles + result.buildingSurveyTiles);
    assert.ok(result.expandedBuildingRecords > 10000, 'expanded regions contain substantial measured coverage');
    assert.equal(result.measuredBuildings, 17506 + result.expandedBuildingRecords);
    const base = pathToFileURL(path.join(output, 'js/survey-tiles/'));
    const manifestBytes = await readFile(new URL('manifest.json', base));
    const manifest = JSON.parse(manifestBytes);
    let requests = 0;
    const reader = createOfflineTileReader({base, fetcher: async url => {
      requests++;
      try { return new Response(await readFile(url)); }
      catch (error) { if (error.code === 'ENOENT') return new Response('', {status: 404}); throw error; }
    }});
    let measured = 0, footprints = 0, streets = 0, roadOnlyStreets = 0,
      roadSurfaceLines = 0, edgeOnlyTiles = 0, roadOnlyTiles = 0, detailedTiles = 0,
      expandedTiles = 0, expandedBuildings = 0, expandedFootprints = 0;
    const ids = new Set(), originalMeasuredIds = new Set(), expandedMeasuredIds = new Set(), polygonIds = new Set();
    for (const [id, entry] of Object.entries(manifest.tiles)) {
      const bounds = entry.bounds;
      const tile = tileAt((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2);
      assert.equal(tile.id, id);
      const raw = await reader(tile);
      assert.equal(raw.source, 'offline');
      assert.equal(raw.dataSource.missingHeightFootprintsRetained, true);
      assert.equal(raw.dataSource.sha256, entry.sha256);
      measured += raw.buildings.length;
      if (raw.coverage === 'roads-only') {
        roadOnlyTiles++; roadOnlyStreets += raw.streets.length;
        assert.equal(entry.coverage, 'roads-only');
        assert.equal(raw.buildings.length, 0, 'street cells cannot masquerade as surveyed buildings');
        assert.equal(raw.sourceCounts.buildings, 0);
        assert.equal(raw.missingHeightFootprints.length, 0);
        assert.ok(raw.surfaceStreets.length > 0, 'measured width support is packaged for each road cell');
        roadSurfaceLines += raw.surfaceStreets.length;
        if (!raw.streets.length) edgeOnlyTiles++;
        assert.equal(entry.surfaceStreetLines, raw.surfaceStreets.length);
        assert.equal(raw.sourceCounts.streets, new Set([...raw.streets, ...raw.surfaceStreets].map(road => road.sourceId)).size);
        for (const road of [...raw.streets, ...raw.surfaceStreets]) {
          assert.equal(road.roadType, 1);
          assert.deepEqual(road.levels, [13, 13]);
          assert.ok(road.width >= 2 && road.width <= 80);
          assert.ok(Number.isSafeInteger(road.sourceId) && road.sourceId > 0);
        }
      } else if (raw.coverage === 'roads-with-buildings') {
        expandedTiles++; expandedBuildings += raw.buildings.length;
        assert.equal(raw.buildingCoverage, 'surveyed');
        assert.ok(raw.buildingSource, 'building provenance remains independent from road provenance');
        assert.equal(entry.measuredBuildingRecords, raw.buildings.length);
        assert.ok(Array.isArray(raw.surfaceStreets));
        assert.equal(raw.sourceCounts.streets, new Set([...raw.streets, ...raw.surfaceStreets].map(road => road.sourceId)).size);
        for (const road of [...raw.streets, ...raw.surfaceStreets]) {
          assert.equal(road.roadType, 1); assert.deepEqual(road.levels, [13, 13]);
          assert.ok(road.width >= 2 && road.width <= 80);
        }
        for (const building of raw.buildings) {
          assert.notEqual(Number(building.featureCode), 1003, 'permit triangles are not measured architecture');
          assert.ok(building.height > 0 && Number.isFinite(building.height));
        }
      } else { detailedTiles++; streets += raw.streets.length; }
      for (const building of raw.buildings) {
        (raw.coverage === 'roads-with-buildings' ? expandedMeasuredIds : originalMeasuredIds).add(String(building.id));
        for (const polygon of building.polygons) {
          assert.equal(polygonOwner(polygon), tile.id);
          const key = String(building.id) + ':' + JSON.stringify(polygon);
          assert.ok(!polygonIds.has(key), 'each source polygon appears exactly once'); polygonIds.add(key);
        }
      }
      for (const record of raw.missingHeightFootprints) {
        assert.equal(record.height, null);
        assert.ok(!(Number(record.sourceHeight) > 0));
        assert.equal(record.sourceCrs, 'EPSG:4326');
        assert.ok(record.geometry.coordinates.length);
        record.polygons.forEach(polygon => assert.equal(polygonOwner(polygon), tile.id));
        assert.ok(!ids.has(String(record.sourceId))); ids.add(String(record.sourceId));
        if (raw.coverage === 'roads-with-buildings') expandedFootprints++;
        else footprints++;
      }
    }
    assert.equal(requests, result.generatedTiles + 1, 'one manifest and exactly one request per tile');
    assert.equal(detailedTiles, 183);
    assert.equal(roadOnlyTiles, result.roadOnlyTiles);
    assert.equal(roadOnlyStreets, result.roadOnlyStreetLines);
    assert.equal(roadSurfaceLines, result.roadOnlySurfaceStreetLines);
    assert.equal(edgeOnlyTiles, result.roadOnlyEdgeCells);
    assert.equal(manifest.generatedTiles, detailedTiles + roadOnlyTiles + expandedTiles);
    assert.equal(manifest.detailedTiles, 183);
    assert.equal(expandedTiles, result.buildingSurveyTiles);
    assert.equal(expandedBuildings, result.expandedBuildingRecords);
    assert.equal(expandedFootprints, result.expandedMissingHeightFootprints);
    assert.equal(measured, 17506 + expandedBuildings); assert.equal(streets, 6090); assert.equal(footprints, 101);
    for (const id of expandedMeasuredIds) assert.ok(!originalMeasuredIds.has(id), 'source building identities never duplicate the protected baseline');
    const supplement = JSON.parse(await readFile(new URL('missing-height-footprints.geojson', base)));
    assert.equal(supplement.features.length, 105);
    supplement.features.forEach(feature => assert.equal(feature.properties.HEIGHTROOF, 0));
    const report = JSON.parse(await readFile(path.join(output, 'preview-verification.json')));
    const compatibility = report.startupCompatibility;
    assert.equal(report.base71SourceFiles['js/main.js'], 'dbef4558c824d66b80236d0cf8027f3ca29abf9f81353d38b5043733ca748cd3');
    assert.equal(Object.keys(report.protectedBuild71Files).length, 5, 'five unchanged anchors remain strict');
    assert.ok(!Object.hasOwn(report.protectedBuild71Files, 'js/main.js'), 'corrected main is identified explicitly');
    assert.equal(digest(await readFile(path.join(output, compatibility.baseline.output))), report.base71SourceFiles['js/main.js']);
    assert.equal(digest(await readFile(path.join(output, compatibility.runtime.output))), compatibility.runtime.sha256);
    assert.equal(digest(await readFile(path.join(output, compatibility.manifest.path))), compatibility.manifest.sha256);
    assert.equal(compatibility.helpers.length, 1);
    assert.equal(compatibility.helpers[0].path, 'js/ugn-wgsl-floats.mjs');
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
    assert.match(assembledIndex, /<link rel="modulepreload" href="\.\/js\/ugn-wgsl-floats\.mjs"\s*\/>/, 'the exact startup helper is preloaded in the packaged page');
    assert.equal(digest(await readFile(path.join(output, compatibility.helpers[0].path))), compatibility.helpers[0].sha256, 'the packaged startup helper matches its provenance pin');
    const cdnPrefix = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@' + engine.commit + '/';
    assert.equal(assembledIndex, sourceIndex.replaceAll(cdnPrefix, './vendor/three/'), 'only fixed import-map CDN prefix changed');
    const pin = JSON.parse(await readFile(new URL('../tools/data/build71-geography/sources.json', import.meta.url))).threeEngine;
    await assert.rejects(validatePinnedThree(fileURLToPath(new URL('../..', import.meta.url)), pin), /exact Build 71 Three revision/);
    assert.equal(report.citywideStreets.records, 119135);
    assert.equal(Object.keys(report.sources.originalTiles).length, 183);
    assert.equal(report.citywideRoadSurface.roadOnlyTiles, roadOnlyTiles);
    assert.equal(report.citywideRoadSurface.roadOnlyStreetLines, roadOnlyStreets);
    assert.equal(report.citywideRoadSurface.roadOnlySurfaceStreetLines, roadSurfaceLines);
    assert.equal(report.citywideRoadSurface.roadOnlyEdgeCells, edgeOnlyTiles);
    assert.equal(report.coverage.detailedTiles, 183);
    assert.equal(report.coverage.roadOnlyTiles, roadOnlyTiles);
    assert.equal(report.coverage.buildingSurveyTiles, expandedTiles);
    assert.equal(report.buildingExpansion.packagedTiles, expandedTiles);
    assert.equal(report.buildingExpansion.measuredBuildingRecords, expandedBuildings);
    assert.equal(report.buildingExpansion.uniqueMeasuredBuildingIds, expandedMeasuredIds.size);
    assert.equal(report.buildingExpansion.retainedMissingHeightFootprints, expandedFootprints);
    const buildingProvenance = JSON.parse(await readFile(path.join(output, 'provenance/building-expansion.json')));
    assert.deepEqual(buildingProvenance, report.buildingExpansion);
    const roadProvenance = JSON.parse(await readFile(path.join(output, 'provenance/citywide-road-surface.json')));
    assert.deepEqual(roadProvenance, report.citywideRoadSurface);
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
