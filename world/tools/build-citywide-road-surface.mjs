#!/usr/bin/env node
// Reproducible, grade-aware CSCL surface input. Does not modify renderer files.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {SOURCES, normalizeStreets} from '../js/nyc-survey.mjs';

export const ROAD_SOURCE = SOURCES.streets.url;
export const ROAD_FIELDS = SOURCES.streets.fields.split(',');
export const ROAD_SURFACE_FIELDS = Object.freeze(['sourceId', 'physicalId', 'name', 'widthMetres', 'roadType', 'fromLevel', 'toLevel', 'flatWorldXY']);
export const ROAD_SURFACE_POLICY = Object.freeze({
  roadTypes: [1], fromLevel: 13, toLevel: 13, widthMinimumMetres: 2, widthMaximumMetres: 80,
  widthSourceUnits: 'feet', widthScaleToMetres: 0.3048, coordinateRoundingMetres: 0.1,
  unknownGrades: 'excluded', unknownWidths: 'excluded', inventedWidths: 0, inventedLevels: 0,
  gradeMeaning: 'CSCL code 13 means At Grade. Original source codes are retained, never recoded to zero.',
  sourceDocumentation: [
    'https://data.cityofnewyork.us/api/views/exjm-f27b/files/cba8af99-6cd5-49fd-9019-b4a6c2d9dff7?download=true&filename=Centerline.pdf',
    'https://github.com/CityOfNewYork/nyc-geo-metadata/blob/main/Metadata/Metadata_StreetCenterline.md'
  ]
});
const SOURCE_FILE = 'citywide-cscl-grade-source.geojson.gz';
const PROVENANCE_FILE = 'source-provenance.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = data => Buffer.from(JSON.stringify(data) + '\n');
const addCount = (counts, value) => { const key = value == null ? 'null' : String(value); counts[key] = (counts[key] || 0) + 1; };
const tenth = value => Math.round(value * 10) / 10;

/** Preserve raw source identity; retain only explicitly documented surface streets. */
export function normalizeRoadSurface(collection) {
  assert.equal(collection?.type, 'FeatureCollection', 'CSCL FeatureCollection required');
  assert.ok(Array.isArray(collection.features), 'CSCL features required');
  const seen = new Set(), records = [], acceptedIds = [];
  const counts = {sourceFeatures: collection.features.length, acceptedFeatures: 0, acceptedRecords: 0,
    acceptedPoints: 0, acceptedSegments: 0, rejectedFeatures: 0,
    rejectionReasons: {}, sourceRoadTypes: {}, sourceGradePairs: {}, sourceGeometryTypes: {}};
  const reject = reason => { counts.rejectedFeatures++; addCount(counts.rejectionReasons, reason); };
  const features = [...collection.features].sort((a, b) => Number(a.properties?.OBJECTID) - Number(b.properties?.OBJECTID));
  for (const feature of features) {
    const properties = feature.properties || {}, sourceId = properties.OBJECTID;
    assert.ok(Number.isSafeInteger(sourceId) && sourceId > 0 && !seen.has(sourceId), 'Invalid or duplicate CSCL OBJECTID');
    seen.add(sourceId);
    const levels = [properties.FRM_LVL_CO ?? null, properties.TO_LVL_CO ?? null];
    addCount(counts.sourceRoadTypes, properties.RW_TYPE);
    addCount(counts.sourceGradePairs, levels.map(v => v ?? 'null').join('/'));
    addCount(counts.sourceGeometryTypes, feature.geometry?.type);
    const lines = feature.geometry?.type === 'LineString' ? [feature.geometry.coordinates]
      : feature.geometry?.type === 'MultiLineString' ? feature.geometry.coordinates : null;
    assert.ok(Array.isArray(lines) && lines.length && lines.every(line => Array.isArray(line) && line.length >= 2 &&
      line.every(p => Array.isArray(p) && p.length >= 2 && p.slice(0, 2).every(Number.isFinite))), 'Invalid CSCL line geometry for ' + sourceId);
    // Each source field is required by the query. Null is an unknown, not grade zero.
    for (const key of ['RW_TYPE', 'ST_WIDTH', 'FRM_LVL_CO', 'TO_LVL_CO', 'PHYSICALID', 'TRAFDIR'])
      assert.ok(Object.hasOwn(properties, key), 'Missing requested source field ' + key + ' for ' + sourceId);
    if (properties.RW_TYPE !== 1) { reject('road-type-not-street'); continue; }
    if (levels.some(v => v === null)) { reject('unknown-grade'); continue; }
    if (levels.some(v => v !== 13)) { reject('not-at-grade-at-both-nodes'); continue; }
    const normalized = normalizeStreets([feature]);
    assert.equal(normalized.length, lines.length, 'Normalization must retain every line part');
    const width = normalized[0].width;
    if (!Number.isFinite(width)) { reject('unknown-width'); continue; }
    if (width < 2 || width > 80) { reject('width-outside-2-to-80-metres'); continue; }
    let kept = 0;
    for (const road of normalized) {
      const flat = road.points.flatMap(p => [tenth(p.x), tenth(p.z)]);
      if (!flat.some((v, i) => i >= 2 && v !== flat[i % 2])) continue;
      records.push([sourceId, properties.PHYSICALID, road.name, width, properties.RW_TYPE, levels[0], levels[1], flat]);
      counts.acceptedPoints += flat.length / 2; counts.acceptedSegments += flat.length / 2 - 1; kept++;
    }
    if (!kept) { reject('degenerate-after-coordinate-rounding'); continue; }
    counts.acceptedFeatures++; acceptedIds.push(sourceId);
  }
  counts.acceptedRecords = records.length;
  assert.equal(counts.acceptedFeatures + counts.rejectedFeatures, collection.features.length, 'Complete feature accounting');
  return {records, counts, sourceIds: [...seen].sort((a, b) => a - b), acceptedIds};
}

async function query(params, {fetcher = fetch, layer = false} = {}) {
  const url = ROAD_SOURCE + (layer ? '' : '/query') + '?' + new URLSearchParams(params);
  let failure;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetcher(url, {signal: AbortSignal.timeout(60000)});
      if (!response.ok) throw Error('CSCL HTTP ' + response.status);
      const data = await response.json();
      if (data.error) throw Error('CSCL query: ' + (data.error.message || JSON.stringify(data.error)));
      return data;
    } catch (error) {
      failure = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  throw failure;
}

/** Fetch at most 2000 IDs per request, six workers, with complete identity checks. */
export async function fetchRoadSource(sourceRoot, {fetcher = fetch} = {}) {
  await mkdir(sourceRoot, {recursive: true});
  const started = performance.now();
  const [metadata, idResult] = await Promise.all([
    query({f: 'json'}, {fetcher, layer: true}),
    query({f: 'json', where: '1=1', returnIdsOnly: 'true'}, {fetcher})
  ]);
  assert.equal(idResult.objectIdFieldName, 'OBJECTID');
  const ids = idResult.objectIds?.slice().sort((a, b) => a - b);
  assert.ok(ids?.length && ids.every(Number.isSafeInteger) && new Set(ids).size === ids.length, 'Unique source IDs required');
  const fields = new Set(metadata.fields?.map(field => field.name));
  assert.ok(ROAD_FIELDS.every(field => fields.has(field)), 'Required CSCL source fields unavailable');
  const size = Math.min(2000, metadata.maxRecordCount);
  assert.ok(Number.isSafeInteger(size) && size > 0, 'Invalid service batch bound');
  const batches = [];
  for (let start = 0; start < ids.length; start += size) batches.push(ids.slice(start, start + size));
  const results = new Array(batches.length); let next = 0, done = 0;
  await Promise.all(Array.from({length: 6}, async () => {
    while (next < batches.length) {
      const index = next++, expected = batches[index];
      const body = await query({f: 'geojson', where: 'OBJECTID>=' + expected[0] + ' AND OBJECTID<=' + expected.at(-1),
        outFields: ROAD_FIELDS.join(','), outSR: '4326', returnGeometry: 'true', orderByFields: 'OBJECTID ASC'}, {fetcher});
      assert.equal(body.type, 'FeatureCollection');
      assert.ok(Array.isArray(body.features) && !body.exceededTransferLimit && !body.properties?.exceededTransferLimit, 'Truncated source batch');
      assert.deepEqual(body.features.map(feature => feature.properties?.OBJECTID).sort((a, b) => a - b), expected, 'Complete source batch identity');
      results[index] = body.features.sort((a, b) => a.properties.OBJECTID - b.properties.OBJECTID);
      if (++done % 5 === 0 || done === batches.length) console.log('Checked CSCL source batches ' + done + '/' + batches.length);
    }
  }));
  const [endingMetadata, endingIds] = await Promise.all([
    query({f: 'json'}, {fetcher, layer: true}), query({f: 'json', where: '1=1', returnIdsOnly: 'true'}, {fetcher})
  ]);
  assert.deepEqual(endingMetadata.editingInfo, metadata.editingInfo, 'Source changed during retrieval');
  assert.deepEqual(endingIds.objectIds.sort((a, b) => a - b), ids, 'Source IDs changed during retrieval');
  const collection = {type: 'FeatureCollection', features: results.flat()}, raw = jsonBytes(collection);
  const compressed = gzipSync(raw, {level: 9, mtime: 0});
  const provenance = {schema: 1, source: ROAD_SOURCE, sourceCRS: 'EPSG:4326', queryOutFields: ROAD_FIELDS,
    fetchedAt: new Date().toISOString(), sourceObjectIdField: 'OBJECTID', sourceCount: ids.length, features: collection.features.length,
    batchSize: size, concurrency: 6, sourceEditingInfo: metadata.editingInfo, sourceIdentityVerifiedAfterFetch: true,
    file: SOURCE_FILE, bytes: compressed.length, sha256: sha256(compressed), decodedBytes: raw.length, decodedSHA256: sha256(raw),
    elapsedSeconds: Math.round(performance.now() - started) / 1000};
  await writeFile(path.join(sourceRoot, SOURCE_FILE), compressed);
  await writeFile(path.join(sourceRoot, PROVENANCE_FILE), jsonBytes(provenance));
  await writeFile(path.join(sourceRoot, 'service-metadata.json'), jsonBytes(metadata));
  await writeFile(path.join(sourceRoot, 'source-object-ids.json'), jsonBytes(ids));
  return provenance;
}

/** Build deterministic compact geometry from the pinned raw source snapshot. */
export async function buildRoadSurface({sourceRoot, output, metadataOutput}) {
  sourceRoot = path.resolve(sourceRoot); output = path.resolve(output);
  metadataOutput = path.resolve(metadataOutput || output.replace(/\.json\.gz$/, '') + '.metadata.json');
  const provenance = JSON.parse(await readFile(path.join(sourceRoot, PROVENANCE_FILE), 'utf8'));
  assert.equal(provenance.source, ROAD_SOURCE); assert.equal(provenance.sourceCRS, 'EPSG:4326');
  assert.equal(provenance.file, SOURCE_FILE); assert.equal(provenance.sourceIdentityVerifiedAfterFetch, true);
  const compressedSource = await readFile(path.join(sourceRoot, SOURCE_FILE));
  assert.equal(compressedSource.length, provenance.bytes); assert.equal(sha256(compressedSource), provenance.sha256, 'Raw source SHA256');
  const raw = gunzipSync(compressedSource, {maxOutputLength: 256 * 1024 * 1024});
  assert.equal(raw.length, provenance.decodedBytes); assert.equal(sha256(raw), provenance.decodedSHA256, 'Raw decoded source SHA256');
  const normalized = normalizeRoadSurface(JSON.parse(raw));
  assert.equal(normalized.counts.sourceFeatures, provenance.sourceCount);
  const sourceIdBytes = await readFile(path.join(sourceRoot, 'source-object-ids.json'));
  assert.deepEqual(JSON.parse(sourceIdBytes), normalized.sourceIds, 'Pinned source ID inventory');
  const sourceIdsSHA256 = sha256(sourceIdBytes), acceptedIdsSHA256 = sha256(jsonBytes(normalized.acceptedIds));
  const payload = {version: 1, source: ROAD_SOURCE, sourceCRS: 'EPSG:4326', sourceCount: provenance.sourceCount,
    sourceSnapshotSHA256: provenance.sha256, sourceObjectIdsSHA256: sourceIdsSHA256,
    fields: ROAD_SURFACE_FIELDS, policy: ROAD_SURFACE_POLICY, records: normalized.records};
  const decoded = jsonBytes(payload), compressed = gzipSync(decoded, {level: 9, mtime: 0});
  const metadata = {schema: 1, builder: 'build-citywide-road-surface', file: path.basename(output),
    bytes: compressed.length, sha256: sha256(compressed), decodedBytes: decoded.length, decodedSHA256: sha256(decoded),
    source: {url: ROAD_SOURCE, crs: 'EPSG:4326', fetchedAt: provenance.fetchedAt, serviceEditingInfo: provenance.sourceEditingInfo,
      file: SOURCE_FILE, bytes: compressedSource.length, sha256: provenance.sha256,
      decodedBytes: raw.length, decodedSHA256: provenance.decodedSHA256,
      objectIdField: 'OBJECTID', objectIdsFile: 'source-object-ids.json', objectIdsSHA256: sourceIdsSHA256,
      count: provenance.sourceCount, identityVerifiedAfterFetch: true},
    fields: ROAD_SURFACE_FIELDS, policy: ROAD_SURFACE_POLICY, counts: normalized.counts,
    acceptedSourceIds: {file: 'road-surface-source-ids.json', count: normalized.acceptedIds.length, sha256: acceptedIdsSHA256},
    frame: {units: 'metres', x: [-54.351, 73845.537, -53872.251], z: [69.424, -40967.61, -97106.601],
      longitudeOrigin: -73.98185, latitudeOrigin: 40.75318, coordinateRoundingMetres: 0.1},
    limitations: ['Endpoint level codes identify at-grade candidates; they are not surveyed elevation profiles.',
      'Only source roadway type 1 (Street), grade 13 at both ends, and recorded widths from 2 to 80 metres are included.',
      'Excluded source geometries, traffic direction, original widths and all level codes remain in the raw snapshot.',
      'Construction status is not in this source query; accepted features may include unbuilt or changed roads in this archived source.']};
  await mkdir(path.dirname(output), {recursive: true});
  await mkdir(path.dirname(metadataOutput), {recursive: true});
  await writeFile(output, compressed); await writeFile(metadataOutput, jsonBytes(metadata));
  await writeFile(path.join(path.dirname(metadataOutput), 'road-surface-source-ids.json'), jsonBytes(normalized.acceptedIds));
  return metadata;
}

function options(args) {
  const values = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--fetch') { values.fetch = true; continue; }
    assert.ok(['--source-root', '--output', '--metadata'].includes(args[i]), 'Unknown option ' + args[i]);
    assert.ok(args[i + 1] && !args[i + 1].startsWith('--'), 'Missing option value');
    values[args[i]] = args[++i];
  }
  assert.ok(values['--source-root'] && values['--output'], '--source-root and --output required');
  return {sourceRoot: values['--source-root'], output: values['--output'], metadataOutput: values['--metadata'], fetchSource: values.fetch};
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const config = options(process.argv.slice(2));
  (async () => {
    if (config.fetchSource) await fetchRoadSource(config.sourceRoot);
    const result = await buildRoadSurface(config);
    console.log(JSON.stringify({file: result.file, bytes: result.bytes, sha256: result.sha256, counts: result.counts}, null, 2));
  })().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}
