// NYC Citywide Street Centerline uses coded vertical levels, not metre offsets.
// Official dictionary: https://github.com/CityOfNewYork/nyc-geo-metadata/blob/main/Metadata/Metadata_StreetCenterline.md
// 13 = at grade; 1–12 = below grade; 14–26 = above grade; 99 = not applicable.
export const CSCL_AT_GRADE = 13;
export const CSCL_SURFACE_ROAD_TYPES = Object.freeze([1, 2, 8, 9, 10, 13]);

function code(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
}

export function isAtGradeStreet(road) {
  return Array.isArray(road?.levels) && road.levels.length === 2 &&
    road.levels.every(level => code(level) === CSCL_AT_GRADE);
}

export function isSurfaceRoad(road) {
  return isAtGradeStreet(road) && CSCL_SURFACE_ROAD_TYPES.includes(code(road.roadType)) &&
    Number.isFinite(road.width) && road.width >= 2 && road.width <= 80;
}
