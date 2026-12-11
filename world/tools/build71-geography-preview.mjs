#!/usr/bin/env node
// Assemble an isolated preview from the Build 71 worktree and pinned GIS inputs.
// No network requests, source edits, deployment, or invented building heights.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {normalizeBuildings, ownedTileData, polygonOwner, tileAt, toLonLat} from '../js/nyc-survey.mjs';
import {TILE_MAX_COMPRESSED, TILE_MAX_DECODED, validateTilePayload} from '../js/survey-offline.mjs';
import {buildCitywideRoadTiles} from './build-citywide-road-tiles.mjs';
import {buildBuildingExpansion} from './build-building-expansion.mjs';

const TOOL_FILE = fileURLToPath(import.meta.url);
const WORLD_ROOT = path.resolve(path.dirname(TOOL_FILE), '..');
const REPOSITORY_ROOT = path.resolve(WORLD_ROOT, '..');
const DATA_ROOT = path.join(path.dirname(TOOL_FILE), 'data/build71-geography');
const OUTPUT_MARKER = '.build71-geography-preview.json';
const STARTUP_TARGET = 'js/main.js';
const STARTUP_HELPER = 'js/ugn-wgsl-floats.mjs';
const BASE71_COMMIT = '95436037cf12d5327dd29a950e94295f36bd29e7';
const BASE71_MAIN_SHA256 = 'dbef4558c824d66b80236d0cf8027f3ca29abf9f81353d38b5043733ca748cd3';
const SCOPE = 'Build 71 foundation with original detailed surveys, six expanded measured-building regions and nearby background building enrichment over recorded citywide roads; building coverage remains bounded and gameplay needs separate verification';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const within = (child, parent) => child === parent || child.startsWith(parent + path.sep);
const count = value => Array.isArray(value) ? value.length : Object.keys(value || {}).length;
const numericSort = (a, b) => String(a).localeCompare(String(b), 'en', {numeric: true});
const sortObject = value => Object.fromEntries(Object.entries(value).sort(([a], [b]) => numericSort(a, b)));

async function exists(file) {
  try { await lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function checkedBytes(file, expected, label = file) {
  const bytes = await readFile(file).catch(error => { throw new Error('Required source unavailable: ' + label, {cause: error}); });
  if (expected.bytes !== undefined) assert.equal(bytes.length, expected.bytes, label + ' byte count');
  assert.equal(sha256(bytes), expected.sha256, label + ' SHA256');
  return bytes;
}

/** Only the reviewed startup delta may differ from the original main anchor. */
export async function validateStartupCompatibility({sources, worldRoot = WORLD_ROOT, dataRoot = DATA_ROOT}) {
  assert.equal(sources.base71Commit, BASE71_COMMIT, 'unchanged Build 71 source commit');
  assert.equal(sources.base71Anchors[STARTUP_TARGET], BASE71_MAIN_SHA256, 'original main anchor must not be replaced');
  const manifestBytes = await readFile(path.join(dataRoot, 'startup-compatibility.json'));
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.schema, 1, 'startup compatibility schema');
  assert.equal(manifest.kind, 'build71-startup-compatibility', 'startup compatibility kind');
  assert.equal(manifest.finalized, true, 'startup compatibility must be finalized against reviewed source');
  assert.equal(manifest.target, STARTUP_TARGET, 'startup compatibility target is main.js only');
  assert.equal(manifest.baseCommit, BASE71_COMMIT, 'startup compatibility baseline revision');
  assert.equal(manifest.baseline?.file, 'baseline/main.js', 'fixed original main snapshot');
  assert.equal(manifest.baseline?.sha256, BASE71_MAIN_SHA256, 'original main snapshot checksum');
  assert.equal(manifest.baseline?.bytes, 44104, 'original main snapshot byte length');
  assert.ok(typeof manifest.reason === 'string' && manifest.reason.trim(), 'documented startup compatibility reason');
  const baseline = await checkedBytes(path.join(dataRoot, 'baseline/main.js'), manifest.baseline, 'original Build 71 main snapshot');
  assert.ok(Array.isArray(manifest.replacements) && manifest.replacements.length > 0, 'explicit startup delta is required');
  const deltaSHA256 = sha256(Buffer.from(JSON.stringify(manifest.replacements) + '\n'));
  assert.equal(deltaSHA256, manifest.deltaSHA256, 'startup delta checksum');
  let reconstructed = baseline.toString('utf8');
  for (const replacement of manifest.replacements) {
    assert.deepEqual(Object.keys(replacement).sort(), ['after', 'before'], 'only literal before/after replacements are allowed');
    assert.ok(typeof replacement.before === 'string' && replacement.before.length > 0 &&
      typeof replacement.after === 'string' && replacement.before !== replacement.after, 'nonempty explicit startup replacement');
    const start = reconstructed.indexOf(replacement.before);
    assert.ok(start >= 0 && reconstructed.indexOf(replacement.before, start + 1) < 0, 'startup delta context must match exactly once');
    reconstructed = reconstructed.slice(0, start) + replacement.after + reconstructed.slice(start + replacement.before.length);
  }
  assert.ok(manifest.runtime && /^[a-f0-9]{64}$/.test(manifest.runtime.sha256) &&
    Number.isInteger(manifest.runtime.bytes) && manifest.runtime.bytes > 0, 'pinned corrected main metadata');
  const runtime = await checkedBytes(path.join(worldRoot, STARTUP_TARGET), manifest.runtime, 'reviewed startup main');
  assert.equal(Buffer.compare(Buffer.from(reconstructed), runtime), 0, 'startup delta reconstructs the entire corrected main exactly');
  assert.notEqual(manifest.runtime.sha256, BASE71_MAIN_SHA256, 'startup delta must be an explicit change');
  assert.ok(Array.isArray(manifest.helpers) && manifest.helpers.length === 1, 'exactly the approved WGSL helper is required');
  const helper = manifest.helpers[0];
  assert.equal(helper.path, STARTUP_HELPER, 'only the approved WGSL helper may accompany the main exception');
  assert.ok(/^[a-f0-9]{64}$/.test(helper.sha256) && Number.isInteger(helper.bytes) && helper.bytes > 0, 'pinned WGSL helper metadata');
  await checkedBytes(path.join(worldRoot, STARTUP_HELPER), helper, 'reviewed WGSL startup helper');
  assert.ok(moduleSpecifiers(runtime.toString()).includes('./ugn-wgsl-floats.mjs'), 'corrected main imports the pinned WGSL helper');
  return {
    baselineBytes: baseline, manifestBytes,
    report: {kind: manifest.kind, reason: manifest.reason, target: STARTUP_TARGET,
      baseCommit: BASE71_COMMIT,
      baseline: {...manifest.baseline, sourcePath: 'world/js/main.js', output: 'provenance/build71-main.js'},
      runtime: {...manifest.runtime, output: STARTUP_TARGET},
      delta: {sha256: deltaSHA256, replacements: manifest.replacements.length},
      helpers: manifest.helpers,
      manifest: {path: 'provenance/startup-compatibility.json', bytes: manifestBytes.length, sha256: sha256(manifestBytes)}}
  };
}

// Static ESM imports/exports, plus literal dynamic imports. The pinned graph is
// plain JavaScript; non-module comments do not start with these declarations.
export function moduleSpecifiers(source) {
  const result = new Set();
  for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\sfrom\s*)?(['"])([^'"\r\n]+)\1/g)) result.add(match[2]);
  for (const match of source.matchAll(/\bimport\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)/g)) result.add(match[2]);
  return [...result];
}

function threeModule(specifier, origin = '') {
  if (specifier === 'three' || specifier === 'three/webgpu') return 'build/three.webgpu.js';
  if (specifier === 'three/tsl') return 'build/three.tsl.js';
  if (specifier.startsWith('three/addons/')) return 'examples/jsm/' + specifier.slice('three/addons/'.length);
  if (specifier.startsWith('.')) {
    const relative = path.posix.normalize(path.posix.join(path.posix.dirname(origin), specifier));
    assert.ok(!relative.startsWith('../') && !path.posix.isAbsolute(relative), 'dependency stays inside pinned checkout');
    return relative;
  }
  throw new Error('Unmapped pinned engine dependency: ' + specifier + ' in ' + origin);
}

async function moduleFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    assert.ok(!entry.isSymbolicLink(), 'source modules must not be symlinks');
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await moduleFiles(file));
    else if (/\.m?js$/.test(entry.name)) files.push(file);
  }
  return files.sort(numericSort);
}

export async function validatePinnedThree(threeRoot, pin) {
  assert.ok(threeRoot, '--three-root is required');
  threeRoot = await realpath(path.resolve(threeRoot));
  const git = (...args) => execFileSync('git', ['-C', threeRoot, ...args], {maxBuffer: 32 * 1024 * 1024});
  assert.equal(git('rev-parse', 'HEAD').toString().trim(), pin.commit, 'exact Build 71 Three revision');
  assert.equal(git('status', '--porcelain', '--untracked-files=no').toString().trim(), '', 'pinned Three checkout has no tracked changes');
  for (const [file, expected] of Object.entries(pin.files)) await checkedBytes(path.join(threeRoot, file), expected, 'pinned engine ' + file);
  const queue = [];
  for (const file of await moduleFiles(path.join(WORLD_ROOT, 'js'))) {
    for (const specifier of moduleSpecifiers(await readFile(file, 'utf8'))) {
      if (specifier === 'three' || specifier.startsWith('three/')) queue.push(threeModule(specifier));
    }
  }
  assert.ok(queue.length, 'world imports pinned engine');
  const files = new Map();
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file)) continue;
    assert.ok(/^(?:build\/|examples\/jsm\/).*\.js$/.test(file), 'only pinned runtime modules are vendored');
    const bytes = await readFile(path.join(threeRoot, file));
    // Verify each addon against the committed blob too, including when git's
    // index carries an assume-unchanged flag that could hide a working edit.
    const committed = git('show', pin.commit + ':' + file);
    assert.equal(sha256(bytes), sha256(committed), 'pinned dependency content ' + file);
    const imports = moduleSpecifiers(bytes.toString());
    files.set(file, {path: file, bytes: bytes.length, sha256: sha256(bytes), bytesData: bytes, imports});
    for (const specifier of imports) queue.push(threeModule(specifier, file));
  }
  for (const file of ['build/three.webgpu.js', 'build/three.core.js', 'build/three.nodes.js', 'build/three.tsl.js']) {
    assert.ok(files.has(file), 'complete pinned engine build graph');
  }
  const license = await checkedBytes(path.join(threeRoot, 'LICENSE'), pin.files.LICENSE, 'Three MIT license');
  files.set('LICENSE', {path: 'LICENSE', bytes: license.length, sha256: sha256(license), bytesData: license, imports: []});
  const sourceIndex = await readFile(path.join(WORLD_ROOT, 'index.html'), 'utf8');
  const importMap = sourceIndex.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(importMap, 'world import map');
  const imports = JSON.parse(importMap[1]).imports;
  const expected = {'three': 'build/three.webgpu.js', 'three/webgpu': 'build/three.webgpu.js',
    'three/tsl': 'build/three.tsl.js', 'three/addons/': 'examples/jsm/'};
  assert.deepEqual(imports, Object.fromEntries(Object.entries(expected).map(([name, suffix]) => [name, pin.cdnPrefix + suffix])), 'unchanged pinned engine import map');
  const localMap = importMap[0].replaceAll(pin.cdnPrefix, './vendor/three/');
  const index = sourceIndex.replace(importMap[0], localMap);
  return {root: threeRoot, repository: pin.repository, commit: pin.commit, files: [...files.values()].sort((a, b) => numericSort(a.path, b.path)),
    index, importMap: Object.fromEntries(Object.entries(expected).map(([name, suffix]) => [name, './vendor/three/' + suffix])),
    sourceIndexSHA256: sha256(Buffer.from(sourceIndex)), assembledIndexSHA256: sha256(Buffer.from(index))};
}

function canonicalTile(id, bounds) {
  assert.match(id, /^grid-\d+-\d+$/, 'canonical grid identifier');
  assert.ok(Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite), id + ' bounds');
  const tile = tileAt((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2);
  assert.equal(tile?.id, id, id + ' canonical global grid identity');
  bounds.forEach((value, i) => assert.ok(Math.abs(value - tile.bounds[i]) < 1e-9, id + ' canonical grid bounds'));
  return tile;
}

function checkPolygonOwnership(raw, tile, allPolygons) {
  for (const building of raw.buildings) for (const polygon of building.polygons) {
    assert.equal(polygonOwner(polygon), tile.id, tile.id + ' measured polygon ownership');
    const identity = building.sourceId + ':' + sha256(Buffer.from(JSON.stringify(polygon)));
    assert.ok(!allPolygons.has(identity), 'duplicate owned measured polygon');
    allPolygons.add(identity);
  }
  for (const road of raw.streets) for (const point of road.points) {
    const [lon, lat] = toLonLat(point.x, point.z);
    assert.ok(lon >= tile.bounds[0] - 1e-8 && lon <= tile.bounds[2] + 1e-8 &&
      lat >= tile.bounds[1] - 1e-8 && lat <= tile.bounds[3] + 1e-8, tile.id + ' clipped street bounds');
  }
}

/** Read and fully validate immutable assets before any output is written. */
export async function readAndValidateInputs(assetsRoot) {
  assetsRoot = await realpath(path.resolve(assetsRoot));
  const sources = JSON.parse(await readFile(path.join(DATA_ROOT, 'sources.json'), 'utf8'));
  const baselineAssets = [];
  for (const entry of sources.generatedAssets) {
    const bytes = await checkedBytes(path.join(assetsRoot, 'baseline-71-clean', entry.path), entry, entry.path);
    baselineAssets.push({...entry, bytesData: bytes});
  }
  const streetBytes = baselineAssets.find(entry => entry.path === 'js/citywide-streets.json.gz').bytesData;
  const streets = JSON.parse(gunzipSync(streetBytes));
  assert.equal(streets.version, 1, 'citywide street format');
  assert.equal(streets.sourceCount, sources.citywideStreets.sourceCount, 'citywide source count');
  assert.equal(streets.records?.length, 119135, '119135 preserved citywide street records');
  assert.equal(streets.source, sources.citywideStreets.source, 'citywide street source');
  const terrain = JSON.parse(baselineAssets.find(entry => entry.path === 'js/terrain/nyc-dem.json').bytesData);
  assert.equal(terrain.width, 1536, 'DEM width');
  assert.equal(terrain.height, 1536, 'DEM height');
  assert.equal(terrain.units, 'meters', 'DEM units');
  const demBytes = gunzipSync(baselineAssets.find(entry => entry.path === 'js/terrain/nyc-dem.f32.gz').bytesData);
  assert.equal(demBytes.length, 1536 * 1536 * 4, 'DEM float32 byte length');
  let minimum = Infinity, maximum = -Infinity;
  for (let offset = 0; offset < demBytes.length; offset += 4) {
    const value = demBytes.readFloatLE(offset);
    assert.ok(Number.isFinite(value), 'finite DEM sample');
    minimum = Math.min(minimum, value); maximum = Math.max(maximum, value);
  }
  assert.equal(minimum, terrain.min, 'DEM minimum');
  assert.equal(maximum, terrain.max, 'DEM maximum');
  assert.equal(terrain.validSamples, 1536 * 1536, 'DEM valid sample count');

  const footprintInputs = {};
  for (const [name, expected] of Object.entries(sources.recoveredFootprints)) {
    footprintInputs[name] = await checkedBytes(path.join(DATA_ROOT, name), expected, 'recovered source ' + name);
  }
  const sourceGeoJSON = JSON.parse(footprintInputs['missing-height-footprints.geojson']);
  const sourceMetadata = JSON.parse(footprintInputs['missing-height-footprints.metadata.json']);
  assert.equal(sourceGeoJSON.type, 'FeatureCollection');
  assert.equal(sourceGeoJSON.features?.length, 105, '105 recovered raw source footprints');
  assert.equal(sourceMetadata.canonicalSHA256, sha256(footprintInputs['missing-height-footprints.geojson']));
  const recoveredIds = new Set(sourceGeoJSON.features.map(feature => String(feature.properties.FID)));
  assert.equal(recoveredIds.size, 105, 'unique recovered source IDs');
  const normalized = normalizeBuildings(sourceGeoJSON.features);
  assert.equal(normalized.buildings.length, 0, 'no measured heights introduced by recovery');
  assert.equal(normalized.invalid, 0, 'recovered source geometry validity');
  assert.equal(normalized.missingHeights, 105, 'source missing-height count');
  assert.equal(normalized.missingHeightFootprints?.length, 105, 'normalized retained footprints');
  assert.ok(normalized.missingHeightFootprints.every(record => record.height === null && record.sourceHeight === 0),
    'zero source roof heights remain unknown, never extruded to invented heights');

  const tileRecords = [], boroughs = [], allTileIds = new Set(), allPolygons = new Set();
  const buildingIds = new Set(), streetIds = new Set(), missingRecords = new Map();
  const emptyTiles = [], unrenderableTiles = {}, failures = {};
  for (const borough of sources.boroughs) {
    const dir = path.join(assetsRoot, 'nyc-v2-artifacts', 'nyc-v2-' + borough.borough);
    const manifestBytes = await checkedBytes(path.join(dir, 'manifest.json'), {sha256: borough.manifestSHA256}, borough.borough + ' source manifest');
    const manifest = JSON.parse(manifestBytes);
    assert.equal(manifest.version, 1);
    assert.equal(manifest.borough, borough.borough);
    assert.equal(manifest.requestedTiles, borough.requested);
    assert.equal(manifest.generatedTiles, borough.generated);
    assert.equal(count(manifest.tiles), borough.generated);
    assert.equal(count(manifest.emptyTiles), borough.empty);
    assert.equal(count(manifest.unrenderableTiles), borough.unrenderable);
    assert.equal(count(manifest.failures), borough.failed);
    assert.equal(manifest.requestedTiles, count(manifest.tiles) + count(manifest.emptyTiles) + count(manifest.unrenderableTiles) + count(manifest.failures));
    const counts = {renderableBuildingRecords: 0, polygons: 0, streetLines: 0, missingHeightQueryRecords: 0};
    for (const [id, entry] of Object.entries(sortObject(manifest.tiles))) {
      assert.ok(!allTileIds.has(id), 'duplicate tile across borough archives'); allTileIds.add(id);
      const tile = canonicalTile(id, entry.bounds);
      assert.match(entry.sha256, /^[a-f0-9]{64}$/);
      assert.equal(entry.file, id + '-' + entry.sha256.slice(0, 16) + '.json.gz', 'source tile filename');
      assert.ok(entry.bytes > 0 && entry.bytes <= TILE_MAX_COMPRESSED, id + ' compressed size limit');
      assert.ok(entry.decodedBytes > 0 && entry.decodedBytes <= TILE_MAX_DECODED, id + ' decoded size limit');
      const compressed = await checkedBytes(path.join(dir, entry.file), entry, borough.borough + '/' + entry.file);
      const decoded = gunzipSync(compressed, {maxOutputLength: TILE_MAX_DECODED});
      assert.equal(decoded.length, entry.decodedBytes, id + ' decoded byte count');
      const payload = JSON.parse(decoded);
      const raw = validateTilePayload(payload, tile);
      checkPolygonOwnership(raw, tile, allPolygons);
      assert.equal(raw.buildings.length, entry.renderableBuildings, id + ' measured building count');
      assert.equal(raw.streets.length, entry.streetLines, id + ' street line count');
      assert.equal(raw.missingHeights, entry.missingHeights, id + ' missing-height count');
      assert.deepEqual(raw.sourceCounts, entry.sourceCounts, id + ' source counts');
      counts.renderableBuildingRecords += raw.buildings.length;
      counts.polygons += raw.buildings.reduce((sum, building) => sum + building.polygons.length, 0);
      counts.streetLines += raw.streets.length;
      counts.missingHeightQueryRecords += raw.missingHeights;
      raw.buildings.forEach(record => buildingIds.add(String(record.sourceId)));
      raw.streets.forEach(record => streetIds.add(String(record.sourceId)));
      for (const record of raw.missingHeightRecords || []) {
        const identity = String(record.sourceId);
        if (missingRecords.has(identity)) assert.deepEqual(record, missingRecords.get(identity), 'consistent cross-tile source identity');
        missingRecords.set(identity, record);
      }
      tileRecords.push({borough: borough.borough, tile, entry, payload});
    }
    for (const [key, value] of Object.entries(counts)) assert.equal(value, borough[key], borough.borough + ' ' + key);
    emptyTiles.push(...manifest.emptyTiles);
    Object.assign(unrenderableTiles, manifest.unrenderableTiles);
    Object.assign(failures, manifest.failures);
    boroughs.push({...borough, ...counts});
  }
  assert.equal(tileRecords.length, 183, '183 verified prebuilt tiles');
  assert.equal(emptyTiles.length, 13, '13 explicitly empty requested tiles');
  assert.equal(allPolygons.size, 17506, '17506 uniquely owned measured polygons');
  assert.equal(buildingIds.size, 17506, 'unique measured source building IDs');
  assert.equal(streetIds.size, 4782, 'unique street source IDs');
  assert.equal(missingRecords.size, 105, 'unique missing-height source IDs in original manifests');
  assert.deepEqual([...missingRecords.keys()].sort(numericSort), [...recoveredIds].sort(numericSort), 'recovered IDs match all source omissions');
  for (const feature of sourceGeoJSON.features) {
    const record = missingRecords.get(String(feature.properties.FID));
    assert.equal(String(feature.properties.DOITT_ID), String(record.id), 'recovered DOITT_ID matches source');
    assert.equal(String(feature.properties.BIN), String(record.bin), 'recovered BIN matches source');
  }

  const footprintOwners = {}, outsideOwners = [];
  for (const record of normalized.missingHeightFootprints) {
    const owners = [...new Set(record.polygons.map(polygonOwner))];
    assert.equal(owners.length, 1, 'each recovered source footprint has one canonical owner');
    assert.ok(owners[0], 'recovered footprint inside global NYC grid');
    footprintOwners[String(record.sourceId)] = owners[0];
    if (!allTileIds.has(owners[0])) outsideOwners.push({sourceId: record.sourceId, tileId: owners[0]});
  }
  assert.equal(outsideOwners.length, 4, 'four footprints retained in supplement beyond current owner tiles');
  const roadSurface = await buildCitywideRoadTiles({sourceFile: path.join(DATA_ROOT, 'citywide-road-source/road-surface.json.gz')});
  const preserveBuildingIds = new Set(tileRecords.flatMap(({payload}) =>
    [...payload.raw.buildings, ...(payload.raw.missingHeightRecords || [])].map(record => String(record.id))));
  const buildingExpansion = await buildBuildingExpansion({
    sourceRoot: path.join(DATA_ROOT, 'building-expansion-source'),
    preserveTileIds: new Set([...allTileIds, ...emptyTiles, ...Object.keys(unrenderableTiles), ...Object.keys(failures)]),
    preserveBuildingIds
  });
  return {assetsRoot, sources, baselineAssets, streets, terrain, footprintInputs, sourceMetadata, normalized,
    tileRecords, boroughs, roadSurface, buildingExpansion, emptyTiles: emptyTiles.sort(numericSort), unrenderableTiles, failures,
    footprintOwners: sortObject(footprintOwners), outsideOwners: outsideOwners.sort((a, b) => numericSort(a.sourceId, b.sourceId))};
}

async function outputSafety(output, assetsRoot, threeRoot) {
  output = path.resolve(output);
  assert.ok(output !== path.parse(output).root, 'output must not be a filesystem root');
  // Resolve the nearest existing ancestor before creating anything. This also
  // rejects a parent symlink that points back into an input tree.
  let ancestor = path.dirname(output);
  const suffix = [path.basename(output)];
  while (!await exists(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor); }
  output = path.join(await realpath(ancestor), ...suffix);
  for (const source of [await realpath(REPOSITORY_ROOT), await realpath(assetsRoot), await realpath(threeRoot)]) {
    assert.ok(!within(output, source) && !within(source, output), 'output must be outside source repository and asset tree');
  }
  if (await exists(output)) {
    assert.ok((await lstat(output)).isDirectory() && !(await lstat(output)).isSymbolicLink(), 'output must be a real directory');
    if ((await readdir(output)).length) {
      const marker = JSON.parse(await readFile(path.join(output, OUTPUT_MARKER), 'utf8').catch(() => {
        throw new Error('Refusing to replace output without this assembler\'s ownership marker');
      }));
      assert.equal(marker.assembler, 'build71-geography-preview', 'output ownership marker');
    }
  }
  await mkdir(path.dirname(output), {recursive: true});
  return output;
}

async function contentInventory(directory, prefix = '') {
  const result = [];
  for (const entry of (await readdir(directory, {withFileTypes: true})).sort((a, b) => numericSort(a.name, b.name))) {
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    assert.ok(!entry.isSymbolicLink(), 'preview may not contain symlinks');
    if (entry.isDirectory()) result.push(...await contentInventory(path.join(directory, entry.name), relative));
    else {
      const bytes = await readFile(path.join(directory, entry.name));
      result.push({path: relative, bytes: bytes.length, sha256: sha256(bytes)});
    }
  }
  return result;
}

/** Produce the world directory directly at output; serve its index.html. */
export async function assemblePreview({assetsRoot, threeRoot, output, revision}) {
  assert.ok(assetsRoot && threeRoot && output && revision, '--assets-root, --three-root, --output and --revision are required');
  assert.match(revision, /^(?:[a-f0-9]{7,40}|working-tree)$/, 'revision must be a commit SHA or working-tree');
  const inputs = await readAndValidateInputs(assetsRoot);
  const engine = await validatePinnedThree(threeRoot, inputs.sources.threeEngine);
  const startupCompatibility = await validateStartupCompatibility({sources: inputs.sources});
  output = await outputSafety(output, inputs.assetsRoot, engine.root);
  for (const [file, expectedHash] of Object.entries(inputs.sources.base71Anchors)) {
    if (file === STARTUP_TARGET) continue; // Original snapshot + explicit reviewed delta were verified above.
    await checkedBytes(path.join(WORLD_ROOT, file), {sha256: expectedHash}, 'protected Build 71 ' + file);
  }
  const stage = output + '.stage-' + process.pid;
  assert.ok(!await exists(stage), 'assembly staging path must be unused');
  await mkdir(stage);
  try {
    for (const name of ['index.html', 'js', 'css', 'LICENSE', 'README.md', 'UGN-UPSTREAM.txt']) {
      await cp(path.join(WORLD_ROOT, name), path.join(stage, name), {recursive: true, dereference: false});
    }
    await writeFile(path.join(stage, '.nojekyll'), '');
    for (const file of engine.files) {
      const target = path.join(stage, 'vendor/three', file.path);
      await mkdir(path.dirname(target), {recursive: true});
      await writeFile(target, file.bytesData);
    }
    await writeFile(path.join(stage, 'index.html'), engine.index);
    await mkdir(path.join(stage, 'provenance'), {recursive: true});
    await writeFile(path.join(stage, 'provenance/build71-main.js'), startupCompatibility.baselineBytes);
    await writeFile(path.join(stage, 'provenance/startup-compatibility.json'), startupCompatibility.manifestBytes);
    for (const entry of inputs.baselineAssets) {
      await mkdir(path.dirname(path.join(stage, entry.path)), {recursive: true});
      await writeFile(path.join(stage, entry.path), entry.bytesData);
    }
    const tileRoot = path.join(stage, 'js/survey-tiles');
    // This is only the newly created staging tree, never the source worktree.
    await rm(tileRoot, {recursive: true, force: true});
    await mkdir(tileRoot, {recursive: true});
    const tileEntries = {}, sourceTileHashes = {};
    const retainedIds = new Set();
    let enrichedTileCount = 0, retainedFootprintCount = 0;
    for (const {borough, tile, entry, payload} of inputs.tileRecords) {
      const owned = ownedTileData({...inputs.normalized, streets: []}, tile).missingHeightFootprints;
      for (const record of owned) {
        assert.equal(record.height, null, 'unmeasured height remains null');
        assert.ok(!retainedIds.has(String(record.sourceId)), 'supplementary footprint owned exactly once');
        retainedIds.add(String(record.sourceId));
      }
      if (owned.length) enrichedTileCount++;
      retainedFootprintCount += owned.length;
      const ownedIds = new Set(owned.map(record => String(record.sourceId)));
      // Preserve all original measured geometry, clipped streets, and source counts.
      const raw = {...payload.raw,
        missingHeightRecords: payload.raw.missingHeightRecords.map(record => ({...record, footprintRetained: ownedIds.has(String(record.sourceId))})),
        missingHeightFootprints: owned,
        missingHeightFootprintsSource: {
          source: inputs.sourceMetadata.source,
          sha256: inputs.sourceMetadata.canonicalSHA256,
          supplementalFile: 'missing-height-footprints.geojson',
          policy: 'Retained ground footprint only; no inferred roof height'
        }
      };
      const enriched = {...payload, raw};
      validateTilePayload(enriched, tile);
      const decoded = Buffer.from(JSON.stringify(enriched));
      const compressed = gzipSync(decoded, {level: 9, mtime: 0});
      assert.ok(compressed.length <= TILE_MAX_COMPRESSED && decoded.length <= TILE_MAX_DECODED, 'enriched tile limits');
      const digest = sha256(compressed), filename = tile.id + '-' + digest.slice(0, 16) + '.json.gz';
      await writeFile(path.join(tileRoot, filename), compressed);
      tileEntries[tile.id] = {...entry, file: filename, sha256: digest, bytes: compressed.length, decodedBytes: decoded.length,
        borough, sourceSHA256: entry.sha256, missingHeightFootprints: owned.length,
        missingHeightRecords: raw.missingHeightRecords};
      sourceTileHashes[tile.id] = {borough, sha256: entry.sha256, bytes: entry.bytes, decodedBytes: entry.decodedBytes};
    }
    assert.equal(retainedFootprintCount, 101, '101 supplementary footprints owned by present tiles');
    assert.equal(enrichedTileCount, 64, '64 tiles enriched with missing-height footprints');
    // Detailed source records always win. Explicit source outcomes must never be
    // silently converted to a different kind of coverage by this extension.
    const detailedIds = new Set(Object.keys(tileEntries));
    const protectedOutcomes = new Set([...inputs.emptyTiles, ...Object.keys(inputs.unrenderableTiles), ...Object.keys(inputs.failures)]);
    const roadSourceIds = new Set(), expansionSourceIds = new Set(), expansionBuildingIds = new Set();
    let roadOnlyTiles = 0, roadOnlyStreetLines = 0, roadOnlySurfaceStreetLines = 0,
      roadOnlyEdgeCells = 0, detailedOverrides = 0, sourceOutcomeOverrides = 0,
      buildingSurveyTiles = 0, expandedBuildingRecords = 0, expandedBuildingPolygons = 0,
      expandedMissingHeightFootprints = 0, expandedPlaceholderFootprints = 0,
      expandedStreetLines = 0, expandedSurfaceStreetLines = 0, expandedEdgeCells = 0;
    async function writeExtensionTile(tile, raw, hasBuildingSurvey) {
      const id = tile.id;
      if (hasBuildingSurvey) {
        assert.equal(raw.coverage, 'roads-with-buildings');
        assert.equal(raw.buildingCoverage, 'surveyed');
        for (const record of raw.buildings) {
          expansionSourceIds.add(String(record.sourceId)); expansionBuildingIds.add(String(record.id));
          for (const polygon of record.polygons) assert.equal(polygonOwner(polygon), id, 'expanded building canonical owner');
        }
      } else {
        assert.equal(raw.coverage, 'roads-only');
        assert.equal(raw.buildings.length, 0, 'street-only cells never invent buildings');
      }
      const payload = {version: 1, id, bounds: tile.bounds, raw};
      validateTilePayload(payload, tile);
      const decoded = Buffer.from(JSON.stringify(payload));
      const compressed = gzipSync(decoded, {level: 9, mtime: 0});
      assert.ok(compressed.length <= TILE_MAX_COMPRESSED && decoded.length <= TILE_MAX_DECODED, 'expanded tile limits');
      const digest = sha256(compressed), filename = id + '-' + digest.slice(0, 16) + '.json.gz';
      await writeFile(path.join(tileRoot, filename), compressed);
      tileEntries[id] = {bounds: tile.bounds, file: filename, sha256: digest, bytes: compressed.length,
        decodedBytes: decoded.length, coverage: raw.coverage, measuredBuildingRecords: raw.buildings.length,
        streetLines: raw.streets.length, surfaceStreetLines: raw.surfaceStreets.length,
        sourceStreetRecords: raw.sourceCounts.streets,
        ...(hasBuildingSurvey ? {buildingCoverage: 'surveyed', missingHeightFootprints: raw.missingHeightFootprints.length,
          placeholderFootprints: raw.placeholderFootprints?.length || 0} : {})};
      if (hasBuildingSurvey) {
        buildingSurveyTiles++; expandedBuildingRecords += raw.buildings.length;
        expandedBuildingPolygons += raw.buildings.reduce((sum, record) => sum + record.polygons.length, 0);
        expandedMissingHeightFootprints += raw.missingHeightFootprints.length;
        expandedPlaceholderFootprints += raw.placeholderFootprints?.length || 0;
        expandedStreetLines += raw.streets.length; expandedSurfaceStreetLines += raw.surfaceStreets.length;
        if (!raw.streets.length && raw.surfaceStreets.length) expandedEdgeCells++;
      } else {
        roadOnlyTiles++; roadOnlyStreetLines += raw.streets.length;
        roadOnlySurfaceStreetLines += raw.surfaceStreets.length;
        if (!raw.streets.length) roadOnlyEdgeCells++;
      }
      for (const road of raw.surfaceStreets) roadSourceIds.add(road.sourceId);
    }
    for (const [id, {tile, raw: roads}] of inputs.roadSurface.tiles) {
      if (detailedIds.has(id)) { detailedOverrides++; continue; }
      if (protectedOutcomes.has(id)) { sourceOutcomeOverrides++; continue; }
      const expansion = inputs.buildingExpansion.tiles.get(id);
      const raw = expansion ? {...roads, ...expansion.raw, coverage: 'roads-with-buildings', buildingCoverage: 'surveyed',
        streets: roads.streets, surfaceStreets: roads.surfaceStreets,
        sourceCounts: {...roads.sourceCounts, buildings: expansion.raw.sourceCounts.buildings}} : roads;
      await writeExtensionTile(tile, raw, !!expansion);
    }
    // Real footprints may occupy a cell with no accepted at-grade centerline.
    // Keep those buildings without fabricating a street to make them loadable.
    for (const [id, {tile, raw: buildings}] of inputs.buildingExpansion.tiles) {
      if (tileEntries[id] || detailedIds.has(id) || protectedOutcomes.has(id)) continue;
      if (!buildings.buildings.length && !buildings.missingHeightFootprints.length) continue;
      await writeExtensionTile(tile, {...buildings, coverage: 'roads-with-buildings', buildingCoverage: 'surveyed',
        streets: [], surfaceStreets: [], sourceCounts: {...buildings.sourceCounts, streets: 0}}, true);
    }
    const citywideRoadSurface = {...inputs.roadSurface.report, roadOnlyTiles,
      roadOnlyStreetLines, roadOnlySurfaceStreetLines, roadOnlyEdgeCells,
      expandedStreetLines, expandedSurfaceStreetLines, expandedEdgeCells,
      uniquePackagedRoadSourceIds: roadSourceIds.size,
      detailedTilesTakingPrecedence: detailedOverrides, explicitSourceOutcomesPreserved: sourceOutcomeOverrides,
      runtimeScope: 'Only nearby eligible outer-borough and existing upper-Manhattan survey land is rendered, at most nine active survey cells. Packaged building surveys take precedence; other road cells request measured building enrichment in one background worker.'};
    const buildingExpansion = {...inputs.buildingExpansion.report,
      packagedTiles: buildingSurveyTiles, measuredBuildingRecords: expandedBuildingRecords,
      measuredBuildingPolygons: expandedBuildingPolygons,
      uniqueMeasuredSourceIds: expansionSourceIds.size, uniqueMeasuredBuildingIds: expansionBuildingIds.size,
      retainedMissingHeightFootprints: expandedMissingHeightFootprints,
      excludedPlaceholderFootprints: expandedPlaceholderFootprints,
      originalDetailedTilesPreserved: 183,
      runtimeScope: 'Packaged measured footprints load with nearby road cells. Outside packaged building coverage, bounded background building-only requests enrich existing road geometry without discarding it on failure.'};
    const totalTiles = Object.keys(tileEntries).length;
    assert.equal(totalTiles, 183 + roadOnlyTiles + buildingSurveyTiles, 'all detailed cells preserved beside road and building extensions');
    await writeFile(path.join(stage, 'provenance/citywide-road-surface.json'), jsonBytes(citywideRoadSurface));
    await writeFile(path.join(stage, 'provenance/building-expansion.json'), jsonBytes(buildingExpansion));
    for (const [name, bytes] of Object.entries(inputs.footprintInputs)) await writeFile(path.join(tileRoot, name), bytes);
    const owners = {source: inputs.sourceMetadata.source, sourceSHA256: inputs.sourceMetadata.canonicalSHA256,
      recovered: 105, assignedToPresentTiles: 101, owners: inputs.footprintOwners, outsidePresentTiles: inputs.outsideOwners};
    await writeFile(path.join(tileRoot, 'missing-height-footprints.owners.json'), jsonBytes(owners));
    const manifest = {version: 1, scope: SCOPE, revision, base71Commit: inputs.sources.base71Commit,
      sourceRun: inputs.sources.sourceRun, requestedDetailedTiles: 196, detailedTiles: 183,
      generatedTiles: totalTiles, roadOnlyTiles, buildingSurveyTiles,
      emptyTiles: inputs.emptyTiles, unrenderableTiles: inputs.unrenderableTiles, failures: inputs.failures,
      supplementaryFootprints: {file: 'missing-height-footprints.geojson', metadata: 'missing-height-footprints.metadata.json',
        owners: 'missing-height-footprints.owners.json', sha256: inputs.sourceMetadata.canonicalSHA256,
        total: 105, assignedToPresentTiles: 101, beyondPresentOwnerTiles: 4, inventedHeights: 0},
      tiles: sortObject(tileEntries)};
    const manifestBytes = jsonBytes(manifest);
    await writeFile(path.join(tileRoot, 'manifest.json'), manifestBytes);
    const inventory = await contentInventory(stage);
    const verification = {
      schema: 1, assembler: 'build71-geography-preview', revision,
      base71Commit: inputs.sources.base71Commit, scope: SCOPE,
      verification: {inputIntegrity: 'passed', canonicalGrid: 'passed', uniqueMeasuredPolygonOwnership: 'passed',
        sourceIdentity: 'passed', missingHeightGeometry: 'passed', browserRendering: 'not-run', gameplay: 'not-run'},
      sources: {repository: inputs.sources.repository, sourceRun: inputs.sources.sourceRun,
        threeEngine: {repository: engine.repository, commit: engine.commit, license: 'MIT',
          sourceIndexSHA256: engine.sourceIndexSHA256, assembledIndexSHA256: engine.assembledIndexSHA256,
          importMap: engine.importMap, files: engine.files.map(({bytesData, ...metadata}) => metadata)},
        boroughArchives: inputs.boroughs.map(({borough, archive, manifestSHA256}) => ({borough, ...archive, manifestSHA256})),
        generatedAssets: inputs.sources.generatedAssets,
        recoveredFootprints: {source: inputs.sourceMetadata.source, fetchedAt: inputs.sourceMetadata.fetchedAt,
          sha256: inputs.sourceMetadata.canonicalSHA256, bytes: inputs.sourceMetadata.canonicalBytes, records: 105,
          metadataSHA256: inputs.sources.recoveredFootprints['missing-height-footprints.metadata.json'].sha256},
        originalTiles: sortObject(sourceTileHashes)},
      coverage: {requestedDetailedTiles: 196, generatedTiles: totalTiles, detailedTiles: 183,
        roadOnlyTiles, roadOnlyStreetLines, roadOnlySurfaceStreetLines, roadOnlyEdgeCells, buildingSurveyTiles,
        expandedBuildingRecords, expandedBuildingPolygons, expandedMissingHeightFootprints,
        explicitlyEmptyTiles: 13, failedTiles: 0,
        unrenderableTiles: 0, originalMeasuredBuildingRecords: 17506,
        measuredBuildingRecords: 17506 + expandedBuildingRecords, measuredBuildingPolygons: 17506 + expandedBuildingPolygons,
        clippedStreetLines: 6090, uniqueStreetSourceIds: 4782, missingHeightQueryRecords: 121,
        uniqueMissingHeightSourceIds: 105, recoveredSourceFootprints: 105, recoveredFootprintsInPresentTiles: 101,
        recoveredFootprintsBeyondPresentOwnerTiles: 4, enrichedTiles: 64, inventedHeights: 0,
        boroughs: inputs.boroughs.map(({archive, manifestSHA256, ...counts}) => counts)},
      missingHeightFootprints: owners,
      citywideStreets: inputs.sources.citywideStreets,
      citywideRoadSurface,
      buildingExpansion,
      terrain: {...inputs.sources.terrain, source: inputs.terrain.source, attribution: inputs.terrain.attribution,
        boundsWGS84: inputs.terrain.boundsWGS84, units: inputs.terrain.units, note: inputs.terrain.note},
      base71SourceFiles: inputs.sources.base71Anchors,
      protectedBuild71Files: Object.fromEntries(Object.entries(inputs.sources.base71Anchors).filter(([file]) => file !== STARTUP_TARGET)),
      startupCompatibility: startupCompatibility.report,
      assembledManifest: {path: 'js/survey-tiles/manifest.json', bytes: manifestBytes.length, sha256: sha256(manifestBytes)},
      files: inventory,
      limitations: [
        'The original 183 detailed cells and six expanded building regions are bounded offline coverage, not completed citywide architecture.',
        'Other nearby street cells request official building footprints in the background. Data service failures retain the already loaded streets, and live enrichment depends on connectivity.',
        'Street cells mask generated streets and buildings only while attached. Beyond the nearby streaming window the existing distant scenery remains. Measured footprints and source roof heights do not establish surveyed facade, roof, or interior detail.',
        'Citywide street source endpoint codes do not establish continuous surveyed road elevation, constructed status, bridges or tunnel geometry. Road meshes follow the existing resampled DEM on eligible land.',
        'Four of the 105 recovered footprints have canonical owner tiles outside this package. All 105 raw geometries remain in the supplement.',
        'Source roof heights for the recovered footprints are zero. They remain unknown and are not replaced with invented heights.',
        'Archived github-pages artifact for Build 71 source run 48479565999 was unavailable. Street and DEM bytes were recovered from the preserved baseline-71-clean URLs and pinned by SHA256.',
        'The 1536 by 1536 DEM is a resampled bare-earth elevation grid, not an exact one-meter reproduction.',
        'The user confirmed successful phone startup of preview f44398d14157463d639b6d64c8e1912d3e3bd526 from source 838eb2afae1ea85a6b31c5dd89a34bc7aee0cf17. Acceptance of subsequent geography changes is separate from that startup confirmation.',
        'These checks verify source integrity, coordinates, ownership, and packaging. Browser appearance, movement, terrain seams, and gameplay require separate verification.'
      ]
    };
    await writeFile(path.join(stage, 'preview-verification.json'), jsonBytes(verification));
    await writeFile(path.join(stage, OUTPUT_MARKER), jsonBytes({assembler: 'build71-geography-preview', base71Commit: inputs.sources.base71Commit}));
    // Refuse external sources even on reruns; only an owned previous output is replaced.
    if (await exists(output)) {
      const backup = output + '.previous-' + process.pid;
      assert.ok(!await exists(backup), 'output backup path must be unused');
      await rename(output, backup);
      try { await rename(stage, output); } catch (error) { await rename(backup, output); throw error; }
      await rm(backup, {recursive: true});
    } else await rename(stage, output);
    const finalInventory = await contentInventory(output);
    return {output, revision, files: finalInventory.length, bytes: finalInventory.reduce((sum, item) => sum + item.bytes, 0),
      generatedTiles: totalTiles, detailedTiles: 183, roadOnlyTiles, roadOnlyStreetLines, buildingSurveyTiles,
      roadOnlySurfaceStreetLines, roadOnlyEdgeCells,
      measuredBuildings: 17506 + expandedBuildingRecords, expandedBuildingRecords, expandedBuildingPolygons,
      expandedMissingHeightFootprints, recoveredFootprints: 105, tileFootprints: 101,
      citywideStreetRecords: 119135, demDimensions: [1536, 1536], manifestSHA256: sha256(manifestBytes)};
  } catch (error) {
    await rm(stage, {recursive: true, force: true});
    throw error;
  }
}

function options(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    assert.ok(['--assets-root', '--three-root', '--output', '--revision'].includes(key), 'unknown option ' + key);
    assert.ok(argv[i + 1] && !argv[i + 1].startsWith('--'), 'missing value for ' + key);
    assert.ok(values[key] === undefined, 'duplicate option ' + key);
    values[key] = argv[++i];
  }
  return {assetsRoot: values['--assets-root'], threeRoot: values['--three-root'], output: values['--output'], revision: values['--revision']};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  assemblePreview(options(process.argv.slice(2))).then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
