// Check downloaded Queens artifacts against the runtime format and geographic grid.
// Passing these checks does not establish independent survey accuracy or gameplay.
import {readFile, writeFile, stat} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {tileAt, toLonLat, polygonOwner} from '../js/nyc-survey.mjs';
import {validateTilePayload, TILE_FORMAT, TILE_MAX_COMPRESSED, TILE_MAX_DECODED} from '../js/survey-offline.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const identity = value => (typeof value === 'string' && value.trim().length > 0)
  || (typeof value === 'number' && Number.isSafeInteger(value));
const sameNumbers = (a, b) => Array.isArray(a) && a.length === b.length
  && a.every((n, i) => Number.isFinite(n) && Math.abs(n - b[i]) < 1e-9);
const requireValue = (condition, message) => { if (!condition) throw Error(message); };
const recordKey = record => JSON.stringify([String(record.id), record.bin ?? null, record.reason]);

function expectedTile(id, bounds) {
  requireValue(/^grid-\d+-\d+$/.test(id), 'Invalid grid ID');
  requireValue(Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)
    && bounds[0] < bounds[2] && bounds[1] < bounds[3], 'Invalid geographic bounds');
  const tile = tileAt((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2);
  requireValue(tile?.id === id && sameNumbers(bounds, tile.bounds), 'Bounds do not match canonical grid cell');
  return tile;
}

function usableRing(points) {
  const origin = points[0];
  // Translate before the shoelace sum to avoid cancellation far from world origin.
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + (p.x - origin.x) * (q.z - origin.z) - (q.x - origin.x) * (p.z - origin.z);
  }, 0);
  return Math.abs(area) > 1e-8;
}

export async function validateQueensGis(dir) {
  const errors = [], warnings = [], byId = new Map(), missingBySource = new Map(), renderedSources = new Set();
  let manifest, buildings = 0, streets = 0, missingHeights = 0, checkedTiles = 0;
  try {
    manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    requireValue(manifest?.version === TILE_FORMAT, 'Unsupported manifest version');
    requireValue(manifest.tiles && typeof manifest.tiles === 'object' && !Array.isArray(manifest.tiles), 'Invalid manifest tiles');
    requireValue(count(manifest.requestedTiles) && manifest.requestedTiles > 0
      && count(manifest.generatedTiles), 'Invalid tile coverage counts');
    requireValue(manifest.generatedTiles === Object.keys(manifest.tiles).length
      && manifest.generatedTiles === manifest.requestedTiles, 'Requested tile coverage incomplete');
    requireValue(Object.hasOwn(manifest.tiles, manifest.center), 'Center tile missing');
    requireValue(!Object.keys(manifest.failures || {}).length, 'Manifest includes failed downloads');
    requireValue(!(manifest.emptyTiles || []).length && !Object.keys(manifest.unrenderableTiles || {}).length,
      'Manifest includes empty or unrenderable requested tiles');
  } catch (error) {
    errors.push('Manifest: ' + error.message);
  }

  if (!errors.length) for (const [tileId, meta] of Object.entries(manifest.tiles)) {
    try {
      const tile = expectedTile(tileId, meta?.bounds);
      requireValue(/^[a-f0-9]{64}$/.test(meta.sha256)
        && meta.file === tileId + '-' + meta.sha256.slice(0, 16) + '.json.gz', 'Invalid artifact filename or digest');
      requireValue(count(meta.bytes) && meta.bytes > 0 && meta.bytes <= TILE_MAX_COMPRESSED
        && count(meta.decodedBytes) && meta.decodedBytes > 0 && meta.decodedBytes <= TILE_MAX_DECODED,
      'Invalid artifact byte budgets');
      const path = join(dir, meta.file), info = await stat(path);
      requireValue(info.isFile() && info.size === meta.bytes, 'Compressed byte count mismatch');
      const bytes = await readFile(path);
      requireValue(bytes.length === meta.bytes
        && createHash('sha256').update(bytes).digest('hex') === meta.sha256, 'Checksum mismatch');
      const decoded = gunzipSync(bytes, {maxOutputLength: meta.decodedBytes});
      requireValue(decoded.length === meta.decodedBytes, 'Decoded byte count mismatch');
      const data = JSON.parse(decoded.toString('utf8'));
      const raw = validateTilePayload(data, tile);
      requireValue(count(meta.renderableBuildings) && count(meta.streetLines)
        && raw.buildings.length === meta.renderableBuildings && raw.streets.length === meta.streetLines,
      'Renderable feature count mismatch');
      requireValue(meta.sourceCounts?.buildings === raw.sourceCounts.buildings
        && meta.sourceCounts?.streets === raw.sourceCounts.streets, 'Source count metadata mismatch');
      requireValue(count(meta.missingHeights) && meta.missingHeights === raw.missingHeights
        && Array.isArray(meta.missingHeightRecords) && meta.missingHeightRecords.length === meta.missingHeights
        && JSON.stringify(meta.missingHeightRecords) === JSON.stringify(raw.missingHeightRecords),
      'Missing-height source records do not match payload');
      requireValue(raw.sourceCounts.buildings >= raw.buildings.length + meta.missingHeights,
        'Building source count omits missing heights');
      const tileMissing = new Set(), tileIds = new Set();
      for (const record of meta.missingHeightRecords) {
        requireValue(identity(record?.sourceId) && identity(record.id)
          && ['missing-roof-height', 'nonpositive-roof-height'].includes(record.reason), 'Invalid missing-height source identity');
        const key = String(record.sourceId);
        requireValue(!tileMissing.has(key), 'Repeated missing-height source ID ' + key);
        tileMissing.add(key);
        requireValue(!missingBySource.has(key) || missingBySource.get(key) === recordKey(record),
          'Conflicting missing-height source ID ' + key);
        missingBySource.set(key, recordKey(record));
      }
      for (const building of raw.buildings) {
        requireValue(identity(building.id) && identity(building.sourceId), 'Building has no source identity');
        const id = String(building.id), prior = byId.get(id);
        requireValue(!tileIds.has(id), 'Repeated building ID inside tile ' + id);
        tileIds.add(id);
        requireValue(!prior || (prior.height === building.height && prior.sourceId === String(building.sourceId)),
          'Conflicting duplicate building ' + id);
        for (const polygon of building.polygons) {
          requireValue(polygonOwner(polygon) === tileId, 'Building polygon belongs to another tile: ' + id);
          requireValue(usableRing(polygon.outer) && polygon.holes.every(usableRing), 'Degenerate building ring: ' + id);
        }
        // A genuine multipart building can own different polygon parts in adjacent cells.
        // Keep its common source identity/height consistent without rejecting distinct parts.
        if (prior) prior.tiles.add(tileId);
        else byId.set(id, {height: building.height, sourceId: String(building.sourceId), tiles: new Set([tileId])});
        renderedSources.add(String(building.sourceId));
      }
      for (const street of raw.streets) {
        requireValue(identity(street.id) && identity(street.sourceId), 'Street has no source identity');
        for (const point of street.points) {
          const [lon, lat] = toLonLat(point.x, point.z);
          requireValue(lon >= tile.bounds[0] - 1e-9 && lon <= tile.bounds[2] + 1e-9
            && lat >= tile.bounds[1] - 1e-9 && lat <= tile.bounds[3] + 1e-9,
          'Street point outside clipped tile bounds: ' + street.id);
        }
        requireValue(street.points.some((p, i) => i > 0
          && Math.hypot(p.x - street.points[i - 1].x, p.z - street.points[i - 1].z) > 1e-6),
        'Zero-length street: ' + street.id);
      }
      buildings += raw.buildings.length;
      streets += raw.streets.length;
      missingHeights += meta.missingHeights;
      checkedTiles++;
    } catch (error) {
      errors.push(tileId + ': ' + error.message);
    }
  }
  for (const id of missingBySource.keys()) if (renderedSources.has(id)) {
    errors.push('Source building ' + id + ' appears both missing-height and renderable');
  }
  const duplicateIds = [...byId.values()].filter(value => value.tiles.size > 1);
  if (missingBySource.size) warnings.push(missingBySource.size + ' distinct source building heights missing ('
    + missingHeights + ' tile-query records); these buildings are not renderable');
  if (duplicateIds.length) warnings.push(duplicateIds.length
    + ' building IDs have polygon parts in multiple tiles; consumers must preserve all owned parts');
  return {status: errors.length ? 'failed' : 'passed-with-limitations',
    scope: 'data integrity and tile-boundary consistency only; no independent geographic or gameplay verification',
    generatedTiles: manifest?.generatedTiles ?? 0, checkedTiles,
    buildingRecords: buildings, uniqueBuildingIds: byId.size, duplicateBuildingIds: duplicateIds.length,
    streetLines: streets, missingSourceHeights: missingHeights, uniqueMissingHeightBuildings: missingBySource.size,
    errors, warnings};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] || 'queens-pilot-tiles';
  const report = await validateQueensGis(dir);
  await writeFile(join(dir, 'validation-report.json'), JSON.stringify(report, null, 2));
  console.log('QUEENS_GIS_VALIDATION', JSON.stringify(report));
  if (report.errors.length) process.exitCode = 1;
}
