#!/usr/bin/env node
// Package the pinned CSCL surface source into the existing bounded survey grid.
// No runtime imports, GPU allocation, replacement buildings or invented grades.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {tileAt, toLonLat, clipSegment} from '../js/nyc-survey.mjs';
import {validateTilePayload} from '../js/survey-offline.mjs';
import {ROAD_SOURCE, ROAD_SURFACE_FIELDS, ROAD_SURFACE_POLICY} from './build-citywide-road-surface.mjs';

const DATA_ROOT = fileURLToPath(new URL('./data/build71-geography/', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const segmentLength = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const FRAME = {units: 'metres', x: [-54.351, 73845.537, -53872.251],
  z: [69.424, -40967.61, -97106.601], longitudeOrigin: -73.98185,
  latitudeOrigin: 40.75318, coordinateRoundingMetres: 0.1};
const DETERMINANT = 73845.537 * -97106.601 - -53872.251 * -40967.61;
const LONGITUDE_PER_METRE = Math.hypot(-97106.601, 53872.251) / Math.abs(DETERMINANT);
const LATITUDE_PER_METRE = Math.hypot(40967.61, 73845.537) / Math.abs(DETERMINANT);
export const SURFACE_SIDEWALK_METRES = 1.8; // Existing inferred sidewalk width, not a source measurement.

// Canonical cells are required to round-trip through tileAt(center), as loadTile
// requires. The source query rectangle ends in an incomplete northern row whose
// center is outside tileAt's accepted domain; it is explicitly excluded here.
const CELLS = new Map();
for (let ix = 0; ix < 145; ix++) for (let iz = 0; iz < 144; iz++) {
  const tile = tileAt((-742700000 + ix * 40000 + 20000) / 1e7,
    (404900000 + iz * 30000 + 15000) / 1e7);
  if (tile && tile.id === `grid-${ix}-${iz}`) CELLS.set(`${ix},${iz}`, tile);
}
export const ROAD_GRID = Object.freeze({west: -74.27, south: 40.49, east: -73.69,
  north: 40.919, longitudeStep: 0.004, latitudeStep: 0.003, columns: 145, rows: 143});
assert.equal(CELLS.size, ROAD_GRID.columns * ROAD_GRID.rows, 'Reviewed canonical grid dimensions');

function checkedRoad(record) {
  assert.ok(Array.isArray(record) && record.length === ROAD_SURFACE_FIELDS.length, 'Road record field count');
  const [sourceId, physicalId, name, width, roadType, fromLevel, toLevel, flat] = record;
  assert.ok(Number.isSafeInteger(sourceId) && sourceId > 0, 'Positive source OBJECTID required');
  assert.ok(physicalId === null || (Number.isSafeInteger(physicalId) && physicalId > 0), 'Invalid physical street ID');
  assert.ok(name === null || (typeof name === 'string' && name.length <= 512), 'Invalid source street name');
  assert.ok(Number.isFinite(width) && width >= 2 && width <= 80, 'Recorded width must be 2–80 metres');
  assert.equal(roadType, 1, 'Citywide surface source accepts Street type 1 only');
  assert.equal(fromLevel, 13, 'Source start must explicitly be at grade');
  assert.equal(toLevel, 13, 'Source end must explicitly be at grade');
  assert.ok(Array.isArray(flat) && flat.length >= 4 && flat.length % 2 === 0 && flat.every(Number.isFinite),
    'Finite two-dimensional road coordinates required');
  const points = [];
  for (let i = 0; i < flat.length; i += 2) {
    const point = {x: flat[i], z: flat[i + 1]}, [lon, lat] = toLonLat(point.x, point.z);
    assert.ok(lon >= -75 && lon <= -73 && lat >= 40 && lat <= 42, 'Road point outside reasonable NYC source bounds');
    points.push(point);
  }
  return {id: physicalId ?? sourceId, sourceId, name, width, roadType,
    direction: null, levels: [fromLevel, toLevel], points};
}

// Exact planar ribbon overlap prevents empty corner neighbors from a coarse
// expanded bounding box. Original segment endpoints and recorded widths are
// used; this test neither lengthens roads nor manufactures junction geometry.
function ribbonIntersectsTile(a, b, radius, bounds) {
  const length = segmentLength(a, b), nx = -(b.z - a.z) / length, nz = (b.x - a.x) / length;
  let polygon = [[a, -1], [b, -1], [b, 1], [a, 1]]
    .map(([point, side]) => toLonLat(point.x + nx * radius * side, point.z + nz * radius * side));
  for (const [axis, boundary, sign] of [[0, bounds[0], 1], [0, bounds[2], -1], [1, bounds[1], 1], [1, bounds[3], -1]]) {
    const clipped = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i], q = polygon[(i + 1) % polygon.length];
      const pIn = (p[axis] - boundary) * sign >= 0, qIn = (q[axis] - boundary) * sign >= 0;
      if (pIn) clipped.push(p);
      if (pIn !== qIn) {
        const t = (boundary - p[axis]) / (q[axis] - p[axis]);
        const point = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        point[axis] = boundary; clipped.push(point);
      }
    }
    polygon = clipped;
    if (polygon.length < 3) return false;
  }
  const origin = polygon[0]; let area = 0;
  for (let i = 1; i + 1 < polygon.length; i++) {
    const p = polygon[i], q = polygon[i + 1];
    area += (p[0] - origin[0]) * (q[1] - origin[1]) - (q[0] - origin[0]) * (p[1] - origin[1]);
  }
  return Math.abs(area) > 1e-18;
}

/** Validate the bytes against reviewed metadata before decoding any source roads. */
export function validateRoadSurfaceBytes(compressed, metadata) {
  assert.equal(metadata?.schema, 1, 'Road source metadata schema');
  assert.equal(metadata.builder, 'build-citywide-road-surface', 'Reviewed road source builder');
  assert.equal(metadata.file, 'road-surface.json.gz', 'Reviewed road source file');
  assert.equal(metadata.source?.url, ROAD_SOURCE, 'Official CSCL source required');
  assert.equal(metadata.source?.crs, 'EPSG:4326', 'Source CRS');
  assert.equal(metadata.source?.identityVerifiedAfterFetch, true, 'Complete source identity verification required');
  assert.deepEqual(metadata.fields, ROAD_SURFACE_FIELDS, 'Pinned field order');
  assert.deepEqual(metadata.policy, ROAD_SURFACE_POLICY, 'Pinned source selection policy');
  assert.deepEqual(metadata.frame, FRAME, 'Pinned world coordinate frame');
  assert.ok(Number.isSafeInteger(metadata.bytes) && metadata.bytes > 0 && metadata.bytes <= 16 * 1024 * 1024,
    'Bounded compressed source size');
  assert.ok(Number.isSafeInteger(metadata.decodedBytes) && metadata.decodedBytes > 0 && metadata.decodedBytes <= 64 * 1024 * 1024,
    'Bounded decoded source size');
  assert.equal(compressed.length, metadata.bytes, 'Pinned compressed road source bytes');
  assert.equal(sha256(compressed), metadata.sha256, 'Pinned compressed road source SHA256');
  const decoded = gunzipSync(compressed, {maxOutputLength: metadata.decodedBytes});
  assert.equal(decoded.length, metadata.decodedBytes, 'Pinned decoded road source bytes');
  assert.equal(sha256(decoded), metadata.decodedSHA256, 'Pinned decoded road source SHA256');
  const source = JSON.parse(decoded);
  assert.equal(source.version, 1, 'Road source payload schema');
  assert.equal(source.source, ROAD_SOURCE, 'Road payload source');
  assert.equal(source.sourceCRS, 'EPSG:4326', 'Road payload CRS');
  assert.equal(source.sourceCount, metadata.source.count, 'Complete original source count');
  assert.equal(source.sourceSnapshotSHA256, metadata.source.sha256, 'Original archived source identity');
  assert.equal(source.sourceObjectIdsSHA256, metadata.source.objectIdsSHA256, 'Original source ID inventory');
  assert.deepEqual(source.fields, ROAD_SURFACE_FIELDS, 'Road payload field order');
  assert.deepEqual(source.policy, ROAD_SURFACE_POLICY, 'Road payload source policy');
  assert.ok(Array.isArray(source.records), 'Road records required');
  assert.equal(source.records.length, metadata.counts.acceptedRecords, 'All accepted records required');
  assert.equal(new Set(source.records.map(record => record[0])).size, metadata.counts.acceptedFeatures,
    'All accepted source identities required');
  return source;
}

/** Clip every source segment into canonical half-open cells, retaining identity. */
export function partitionRoadRecords(records) {
  assert.ok(Array.isArray(records), 'Road record array required');
  const tiles = new Map(), sourceIds = new Set(), surfaceSourceIds = new Set();
  const counts = {sourceRecords: records.length, sourceFeatures: 0, sourcePoints: 0, sourceSegments: 0,
    zeroLengthSegments: 0, retainedSourceSegments: 0, outsideGridSegments: 0, partiallyOutsideGridSegments: 0,
    clippedSegments: 0, clippedStreetLines: 0, generatedTiles: 0, centerlineTiles: 0, surfaceOnlyTiles: 0,
    surfaceStreetLines: 0, surfaceClippedSegments: 0, surfaceSourceFeatures: 0,
    sourceLengthMetres: 0, retainedLengthMetres: 0, outsideGridLengthMetres: 0};
  for (const record of records) {
    const road = checkedRoad(record), current = new Map(), surfaceCurrent = new Map();
    const radius = road.width / 2 + SURFACE_SIDEWALK_METRES;
    const haloLongitude = radius * LONGITUDE_PER_METRE, haloLatitude = radius * LATITUDE_PER_METRE;
    sourceIds.add(road.sourceId); counts.sourcePoints += road.points.length;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i], length = segmentLength(a, b);
      counts.sourceSegments++; counts.sourceLengthMetres += length;
      if (length < 1e-9) { counts.zeroLengthSegments++; continue; }
      const [lonA, latA] = toLonLat(a.x, a.z), [lonB, latB] = toLonLat(b.x, b.z);
      // A one-cell margin lets clipSegment apply its exact shared-edge rule,
      // including coordinates numerically indistinguishable from a grid edge.
      const i0 = Math.max(0, Math.floor((Math.min(lonA, lonB) - ROAD_GRID.west) / ROAD_GRID.longitudeStep) - 1);
      const i1 = Math.min(ROAD_GRID.columns - 1, Math.floor((Math.max(lonA, lonB) - ROAD_GRID.west) / ROAD_GRID.longitudeStep) + 1);
      const j0 = Math.max(0, Math.floor((Math.min(latA, latB) - ROAD_GRID.south) / ROAD_GRID.latitudeStep) - 1);
      const j1 = Math.min(ROAD_GRID.rows - 1, Math.floor((Math.max(latA, latB) - ROAD_GRID.south) / ROAD_GRID.latitudeStep) + 1);
      let retained = 0;
      for (let ix = i0; ix <= i1; ix++) for (let iz = j0; iz <= j1; iz++) {
        const tile = CELLS.get(`${ix},${iz}`);
        if (!tile) continue;
        const clipped = clipSegment(a, b, tile.bounds), keptLength = clipped ? segmentLength(...clipped) : 0;
        const surfaceClipped = ribbonIntersectsTile(a, b, radius, tile.bounds) ?
          clipSegment(a, b, [tile.bounds[0] - haloLongitude, tile.bounds[1] - haloLatitude,
            tile.bounds[2] + haloLongitude, tile.bounds[3] + haloLatitude]) : null;
        if (keptLength < 1e-9 && !surfaceClipped) continue;
        let entry = tiles.get(tile.id);
        if (!entry) {
          entry = {tile, raw: {bounds: [...tile.bounds], center: [...tile.center], coverage: 'roads-only',
            buildingCoverage: 'not-included', buildings: [], streets: [], surfaceStreets: [], missingHeights: 0,
            missingHeightRecords: [], missingHeightFootprints: [], invalid: 0,
            sourceCounts: {buildings: 0, streets: 0, canonicalStreets: 0}}, sourceIds: new Set(), canonicalIds: new Set()};
          tiles.set(tile.id, entry);
        }
        entry.sourceIds.add(road.sourceId);
        if (keptLength >= 1e-9) {
          retained += keptLength; counts.clippedSegments++; entry.canonicalIds.add(road.sourceId);
          const previous = current.get(tile.id);
          if (previous && segmentLength(previous.points.at(-1), clipped[0]) < 1e-7) previous.points.push(clipped[1]);
          else {
            const piece = {...road, levels: [...road.levels], points: clipped};
            entry.raw.streets.push(piece); current.set(tile.id, piece); counts.clippedStreetLines++;
          }
        }
        if (surfaceClipped && segmentLength(...surfaceClipped) >= 1e-9) {
          surfaceSourceIds.add(road.sourceId); counts.surfaceClippedSegments++;
          const previous = surfaceCurrent.get(tile.id);
          if (previous && segmentLength(previous.points.at(-1), surfaceClipped[0]) < 1e-7) previous.points.push(surfaceClipped[1]);
          else {
            const piece = {...road, levels: [...road.levels], points: surfaceClipped};
            entry.raw.surfaceStreets.push(piece); surfaceCurrent.set(tile.id, piece); counts.surfaceStreetLines++;
          }
        }
      }
      const tolerance = Math.max(1e-6, length * 1e-9);
      assert.ok(retained <= length + tolerance, 'Tile ownership must not duplicate source segment length');
      if (retained > 0) counts.retainedSourceSegments++;
      else counts.outsideGridSegments++;
      const difference = Math.max(0, length - retained), outside = difference > tolerance ? difference : 0;
      if (retained > 0 && outside > tolerance) counts.partiallyOutsideGridSegments++;
      counts.retainedLengthMetres += retained; counts.outsideGridLengthMetres += outside;
    }
  }
  counts.sourceFeatures = sourceIds.size; counts.generatedTiles = tiles.size; counts.surfaceSourceFeatures = surfaceSourceIds.size;
  assert.equal(counts.sourceSegments, counts.zeroLengthSegments + counts.retainedSourceSegments + counts.outsideGridSegments,
    'Every source segment must be classified');
  assert.ok(Math.abs(counts.sourceLengthMetres - counts.retainedLengthMetres - counts.outsideGridLengthMetres) <
    Math.max(1e-5, counts.sourceLengthMetres * 1e-10), 'Clipping conserves source length');
  const ordered = new Map([...tiles].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  for (const {tile, raw, sourceIds: ids, canonicalIds} of ordered.values()) {
    raw.sourceCounts.streets = ids.size;
    raw.sourceCounts.canonicalStreets = canonicalIds.size;
    if (raw.streets.length) counts.centerlineTiles++; else counts.surfaceOnlyTiles++;
    validateTilePayload({version: 1, id: tile.id, bounds: tile.bounds, raw}, tile);
  }
  for (const entry of ordered.values()) {delete entry.sourceIds; delete entry.canonicalIds;}
  return {tiles: ordered, counts};
}

/** Return ready-to-package raw survey cells; callers preserve detailed cells. */
export async function buildCitywideRoadTiles({sourceFile = path.join(DATA_ROOT, 'citywide-road-source/road-surface.json.gz'),
  metadataFile = path.join(DATA_ROOT, 'citywide-road-source.json')} = {}) {
  const [compressed, metadataBytes] = await Promise.all([readFile(sourceFile), readFile(metadataFile)]);
  const metadata = JSON.parse(metadataBytes), source = validateRoadSurfaceBytes(compressed, metadata);
  const result = partitionRoadRecords(source.records);
  assert.equal(result.counts.sourceRecords, metadata.counts.acceptedRecords, 'Pinned accepted record count');
  assert.equal(result.counts.sourceFeatures, metadata.counts.acceptedFeatures, 'Pinned accepted source count');
  assert.equal(result.counts.sourcePoints, metadata.counts.acceptedPoints, 'Pinned accepted point count');
  assert.equal(result.counts.sourceSegments, metadata.counts.acceptedSegments, 'Pinned accepted segment count');
  return {tiles: result.tiles, report: {schema: 1, builder: 'build-citywide-road-tiles',
    source: {url: ROAD_SOURCE, file: metadata.file, bytes: compressed.length, sha256: metadata.sha256,
      decodedBytes: metadata.decodedBytes, decodedSHA256: metadata.decodedSHA256,
      metadataSHA256: sha256(metadataBytes), archivedRawSHA256: metadata.source.sha256,
      sourceObjectIdsSHA256: metadata.source.objectIdsSHA256, sourceCount: metadata.source.count},
    grid: {...ROAD_GRID, ownership: 'Canonical tileAt grid; east/north owner for shared-edge segments'},
    policy: metadata.policy, counts: result.counts,
    surfaceBuffer: {recordedRoadHalfWidth: true, inferredSidewalkWidthMetres: SURFACE_SIDEWALK_METRES,
      selection: 'Original source ribbon intersects the canonical tile; stored original line portion is clipped only to its width halo',
      extrapolatedEndpoints: 0, canonicalCenterlinesUnchanged: true},
    limitations: ['Road-only cells contain no surveyed building coverage; zero building records does not mean no buildings exist.',
      'Only recorded Street type 1 with two at-grade endpoints and recorded 2–80 metre widths is included.',
      'Endpoint grade codes are not surveyed continuous elevation profiles; terrain uses the existing DEM separately.',
      'Only canonical cells whose center round-trips through tileAt are packaged; all other source segment length is accounted as outside-grid.',
      'The caller must preserve existing detailed cells instead of replacing them with road-only data.']}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  assert.ok(args.length === 0 || args.length === 1, 'Optional argument is the pinned road-surface.json.gz file');
  buildCitywideRoadTiles(args.length ? {sourceFile: args[0]} : {})
    .then(result => console.log(JSON.stringify(result.report, null, 2)))
    .catch(error => {console.error(error.stack || error.message); process.exitCode = 1;});
}
