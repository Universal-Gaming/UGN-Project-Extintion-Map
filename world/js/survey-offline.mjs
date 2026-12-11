// Verified, same-origin geography inputs for the unchanged Build 71 renderer.
// This module performs no scene creation, GPU allocation, or coordinate transform.
export const TILE_FORMAT = 1;
export const TILE_MAX_COMPRESSED = 4 * 1024 * 1024;
export const TILE_MAX_DECODED = 24 * 1024 * 1024;

const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.z);
const matches = (a, b) => Array.isArray(a) && Array.isArray(b) &&
  a.length === b.length && a.every((v, i) => Number.isFinite(v) && Number.isFinite(b[i]) && Math.abs(v - b[i]) < 1e-9);
const missing = response => response.status === 404 || response.status === 410;
function failure(message, code = 'OFFLINE_TILE_INVALID') {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function validateTilePayload(payload, tile) {
  if (payload?.version !== TILE_FORMAT || payload.id !== tile.id || !matches(payload.bounds, tile.bounds)) {
    throw failure('Offline tile identity mismatch');
  }
  const data = payload.raw;
  if (!data || !matches(data.bounds, tile.bounds) || !matches(data.center, tile.center) ||
      !Array.isArray(data.buildings) || !Array.isArray(data.streets) || !data.sourceCounts) {
    throw failure('Malformed offline tile');
  }
  if (!Number.isInteger(data.sourceCounts.buildings) || !Number.isInteger(data.sourceCounts.streets) ||
      data.sourceCounts.buildings < data.buildings.length || data.sourceCounts.streets < 0) {
    throw failure('Invalid offline source counts');
  }
  const roadsOnly = data.coverage === 'roads-only';
  const expandedBuildings = data.coverage === 'roads-with-buildings';
  const measuredRoadSurface = roadsOnly || expandedBuildings;
  const surfaceStreets = data.surfaceStreets ?? [];
  if (!Array.isArray(surfaceStreets) || (data.surfaceStreets !== undefined && !measuredRoadSurface)) {
    throw failure('Invalid offline surface street coverage');
  }
  if (roadsOnly && (data.buildings.length || data.sourceCounts.buildings !== 0)) throw failure('Road-only tile cannot claim building coverage');
  if (expandedBuildings && (data.buildingCoverage !== 'surveyed' ||
      data.buildingSource?.kind !== 'packaged-building-survey' ||
      typeof data.buildingSource.source !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.buildingSource.sourceSnapshotSHA256 || ''))) {
    throw failure('Missing expanded building source provenance');
  }
  if (!data.buildings.length && !data.streets.length && !surfaceStreets.length &&
      !(expandedBuildings && data.missingHeightFootprints?.length)) throw failure('Empty offline tile', 'UNRENDERABLE_TILE');
  for (const building of data.buildings) {
    if (!Number.isFinite(building.height) || building.height <= 0 ||
        !Array.isArray(building.polygons) || !building.polygons.length) {
      throw failure('Invalid offline building height or footprint');
    }
    if (expandedBuildings && (!Number.isSafeInteger(building.sourceId) || building.sourceId < 0 ||
        Number(building.featureCode) === 1003)) throw failure('Invalid measured building identity or placeholder');
    for (const polygon of building.polygons) {
      if (!Array.isArray(polygon.outer) || polygon.outer.length < 3 || !polygon.outer.every(finitePoint) ||
          !Array.isArray(polygon.holes) || polygon.holes.some(h => !Array.isArray(h) || h.length < 3 || !h.every(finitePoint))) {
        throw failure('Invalid offline polygon');
      }
    }
  }
  const roadSourceIds = new Set();
  for (const road of [...data.streets, ...surfaceStreets]) {
    if (!Array.isArray(road.points) || road.points.length < 2 || !road.points.every(finitePoint) ||
        !Array.isArray(road.levels) || road.levels.length !== 2) throw failure('Invalid offline road geometry');
    if (measuredRoadSurface) {
      if (!Number.isSafeInteger(road.sourceId) || road.sourceId <= 0 || road.roadType !== 1 ||
          road.levels.some(level => level !== 13) || !Number.isFinite(road.width) || road.width < 2 || road.width > 80) {
        throw failure('Invalid road-only source identity, grade, or width');
      }
      roadSourceIds.add(road.sourceId);
    }
  }
  if (measuredRoadSurface && roadSourceIds.size > data.sourceCounts.streets) throw failure('Invalid road-only source count');
  for (const key of ['missingHeightFootprints', 'missingHeightRecords', 'placeholderFootprints']) {
    if (data[key] === undefined) continue;
    if (!Array.isArray(data[key])) throw failure('Invalid offline missing-height records');
    for (const record of data[key]) {
      if (!record || typeof record !== 'object') throw failure('Invalid offline missing-height record');
      if (expandedBuildings && key === 'missingHeightFootprints' && (record.height !== null ||
          Number(record.featureCode) === 1003)) throw failure('Unknown building heights must remain unknown');
      if (record.polygons === undefined && key === 'missingHeightRecords') continue;
      if (!Array.isArray(record.polygons) || !record.polygons.length) throw failure('Missing offline retained footprint');
      for (const polygon of record.polygons) {
        if (!Array.isArray(polygon.outer) || polygon.outer.length < 3 || !polygon.outer.every(finitePoint) ||
            !Array.isArray(polygon.holes) || polygon.holes.some(h => !Array.isArray(h) || h.length < 3 || !h.every(finitePoint))) {
          throw failure('Invalid offline retained footprint');
        }
      }
    }
  }
  return data;
}

export async function sha256Hex(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

export function createOfflineTileReader({fetcher = fetch, base = new URL('./survey-tiles/', import.meta.url)} = {}) {
  let manifest;
  async function getManifest() {
    if (!manifest) manifest = (async () => {
      const response = await fetcher(new URL('manifest.json', base), {signal: AbortSignal.timeout(10000)});
      if (missing(response)) return null;
      if (!response.ok) throw failure('Offline manifest HTTP ' + response.status, 'OFFLINE_TILE_UNAVAILABLE');
      const value = await response.json();
      if (value?.version !== TILE_FORMAT || !value.tiles || typeof value.tiles !== 'object' || Array.isArray(value.tiles)) {
        throw failure('Invalid offline tile manifest');
      }
      return value;
    })().catch(error => { manifest = null; throw error; });
    return manifest;
  }

  // Only an absent manifest/entry/file permits live-source fallback. An integrity
  // error remains an error so the caller keeps the baseline scenery intact.
  return async tile => {
    const index = await getManifest();
    if (!index) return null;
    if (!Object.hasOwn(index.tiles, tile.id)) {
      if (Array.isArray(index.emptyTiles) && index.emptyTiles.includes(tile.id)) {
        throw failure('Confirmed empty prebuilt geographic tile', 'EMPTY_TILE');
      }
      if (index.unrenderableTiles && Object.hasOwn(index.unrenderableTiles, tile.id)) {
        throw failure('Prebuilt geographic tile has no measured renderable features', 'UNRENDERABLE_TILE');
      }
      if (index.failures && Object.hasOwn(index.failures, tile.id)) {
        throw failure('Prebuilt geographic source query failed for ' + tile.id, 'OFFLINE_SOURCE_FAILURE');
      }
      return null;
    }
    const entry = index.tiles[tile.id];
    if (!entry || !matches(entry.bounds, tile.bounds) ||
        !Number.isInteger(entry.bytes) || entry.bytes <= 0 || entry.bytes > TILE_MAX_COMPRESSED ||
        !Number.isInteger(entry.decodedBytes) || entry.decodedBytes <= 0 || entry.decodedBytes > TILE_MAX_DECODED ||
        !/^[a-f0-9]{64}$/.test(entry.sha256) || entry.file !== tile.id + '-' + entry.sha256.slice(0, 16) + '.json.gz') {
      throw failure('Invalid offline tile metadata');
    }
    const response = await fetcher(new URL(entry.file, base), {signal: AbortSignal.timeout(20000)});
    if (missing(response)) return null;
    if (!response.ok) throw failure('Offline tile HTTP ' + response.status, 'OFFLINE_TILE_UNAVAILABLE');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== entry.bytes || await sha256Hex(bytes) !== entry.sha256) {
      throw failure('Offline tile checksum mismatch');
    }
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > entry.decodedBytes || size > TILE_MAX_DECODED) throw failure('Offline tile exceeds decoded size');
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (size !== entry.decodedBytes) throw failure('Offline tile decoded length mismatch');
    const data = validateTilePayload(JSON.parse(await new Blob(chunks).text()), tile);
    return {...data, source: 'offline', dataSource: {
      kind: 'offline', tileId: tile.id, sha256: entry.sha256, bytes: entry.bytes,
      scope: index.scope ?? 'Bounded surveyed tile coverage',
      // Historic V2 archives retain IDs, but not the missing-height footprints.
      missingHeightFootprintsRetained: Array.isArray(data.missingHeightFootprints)
    }};
  };
}
