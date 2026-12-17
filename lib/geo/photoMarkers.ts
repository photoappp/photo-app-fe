import type { Photo } from "@/types/Photo";
type MapCoordinate = Pick<Photo, "takenAt" | "city" | "country"> & {
  sourceUri: string;
  latitude: number;
  longitude: number;
  thumbnailUri?: string | null;
};
/* 2026.05.12 이미지 로드 실패 시에도 좌표 마커는 유지하기 위해 공통 placeholder 이미지를 정의 by June
   2026.05.26 컴포넌트 외부로 이동해 useEffect 의존성 경고를 제거 by yen */
export const FALLBACK_MARKER_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'><rect width='100%' height='100%' rx='16' ry='16' fill='#EEF2FF'/><circle cx='40' cy='40' r='14' fill='#6366F1'/></svg>",
  );
const MAP_MARKER_VISIBLE_THUMBNAIL_MAX = 24;
const MAP_MARKER_DETAIL_ZOOM = 15.0;
const MAP_MARKER_THUMBNAIL_LOW_BUDGET = 8;
const MAP_MARKER_THUMBNAIL_MID_BUDGET = 12;
const MAP_MARKER_THUMBNAIL_HIGH_BUDGET = 16;
export type ViewportBounds = {
  north: number;
  south: number;
  east: number;
  west: number;
} | null;

const getTakenAtValue = (coord: { takenAt?: number | null }) => {
  const value = Number(coord.takenAt);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
};

const isBetterRepresentative = (
  candidate: MapCoordinate,
  current: MapCoordinate | null,
) => {
  if (!current) return true;
  const candidateTaken = getTakenAtValue(candidate);
  const currentTaken = getTakenAtValue(current);
  if (candidateTaken !== currentTaken) return candidateTaken > currentTaken;
  const candidateHasThumb =
    candidate.thumbnailUri && candidate.thumbnailUri !== FALLBACK_MARKER_URI;
  const currentHasThumb =
    current.thumbnailUri && current.thumbnailUri !== FALLBACK_MARKER_URI;
  if (candidateHasThumb !== currentHasThumb) return !!candidateHasThumb;
  return String(candidate.sourceUri ?? "") > String(current.sourceUri ?? "");
};

const normalizeLongitudeForBounds = (
  longitude: number,
  bounds: ViewportBounds,
) => {
  if (!bounds || bounds.west <= bounds.east) return longitude;
  return longitude < bounds.west ? longitude + 360 : longitude;
};

export function getMapBounds(
  coordinates: MapCoordinate[],
  viewportBounds: ViewportBounds,
) {
  if (viewportBounds) return viewportBounds;
  let north = -Infinity;
  let south = Infinity;
  let east = -Infinity;
  let west = Infinity;
  for (const coord of coordinates) {
    const lat = Number(coord.latitude);
    const lng = Number(coord.longitude);
    if (Number.isFinite(lat)) {
      north = Math.max(north, lat);
      south = Math.min(south, lat);
    }
    if (Number.isFinite(lng)) {
      east = Math.max(east, lng);
      west = Math.min(west, lng);
    }
  }
  return north === -Infinity || east === -Infinity
    ? null
    : { north, south, east, west };
}
export function buildMapMarkers(
  coordinates: MapCoordinate[],
  mapZoom: number,
  effectiveBounds: ViewportBounds,
) {
  if (!effectiveBounds || coordinates.length === 0) return [];
  if ((mapZoom || 2) >= MAP_MARKER_DETAIL_ZOOM) {
    return coordinates.map((coord) => ({
      sourceUri: coord.sourceUri,
      sourcePhotos: [
        {
          sourceUri: coord.sourceUri,
          city: coord.city,
          country: coord.country,
          takenAt: coord.takenAt,
        },
      ],
      latitude: coord.latitude,
      longitude: coord.longitude,
      markerUri:
        coord.thumbnailUri && coord.thumbnailUri !== FALLBACK_MARKER_URI
          ? coord.thumbnailUri
          : FALLBACK_MARKER_URI,
      city: coord.city,
      country: coord.country,
      takenAt: coord.takenAt,
      count: 1,
      isCluster: false,
      renderMode: "photo" as const,
    }));
  }

  const latSpan = Math.max(
    0.000001,
    effectiveBounds.north - effectiveBounds.south,
  );
  const lngSpan = Math.max(
    0.000001,
    effectiveBounds.west <= effectiveBounds.east
      ? effectiveBounds.east - effectiveBounds.west
      : 180 - effectiveBounds.west + (effectiveBounds.east + 180),
  );

  const zoom = mapZoom || 2;
  const densityBias = Math.max(0, 13 - zoom);
  const budget = Math.min(
    MAP_MARKER_VISIBLE_THUMBNAIL_MAX,
    Math.max(6, Math.round(8 + Math.max(0, zoom - 6) * 2)),
  );
  const cols = Math.max(1, Math.round(Math.sqrt(budget + densityBias * 1.5)));
  const rows = Math.max(1, Math.ceil((budget + densityBias) / cols));

  const clusters = new Map<
    string,
    {
      items: MapCoordinate[];
      latest: MapCoordinate | null;
      representativeInView: boolean;
    }
  >();
  coordinates.forEach((coord) => {
    const latitude = Number(coord.latitude);
    const latNorm = Math.min(
      0.999999,
      Math.max(0, (latitude - effectiveBounds.south) / latSpan),
    );
    const lngAdjusted = normalizeLongitudeForBounds(
      Number(coord.longitude),
      effectiveBounds,
    );
    const lngBase = effectiveBounds.west;
    const east =
      effectiveBounds.east < lngBase
        ? effectiveBounds.east + 360
        : effectiveBounds.east;
    const inView =
      latitude >= effectiveBounds.south &&
      latitude <= effectiveBounds.north &&
      lngAdjusted >= lngBase &&
      lngAdjusted <= east;
    const lngNorm = Math.min(
      0.999999,
      Math.max(0, (lngAdjusted - lngBase) / lngSpan),
    );
    const row = Math.min(rows - 1, Math.floor(latNorm * rows));
    const col = Math.min(cols - 1, Math.floor(lngNorm * cols));
    const key = `${row}:${col}`;
    const bucket = clusters.get(key) ?? {
      items: [] as MapCoordinate[],
      latest: null,
      representativeInView: false,
    };
    bucket.items.push(coord);
    // An off-screen photo can share an edge cell with a visible photo.
    if (
      inView !== bucket.representativeInView
        ? inView
        : isBetterRepresentative(coord, bucket.latest)
    ) {
      bucket.latest = coord;
      bucket.representativeInView = inView;
    }
    clusters.set(key, bucket);
  });

  return Array.from(clusters.values()).map(({ items, latest }) => {
    const representative = latest ?? items[0];
    const count = items.length;

    return {
      sourceUri: representative.sourceUri,
      sourcePhotos: [...items]
        .sort((left, right) => {
          const leftTaken = getTakenAtValue(left);
          const rightTaken = getTakenAtValue(right);
          if (leftTaken !== rightTaken) return rightTaken - leftTaken;
          return String(left.sourceUri ?? "").localeCompare(
            String(right.sourceUri ?? ""),
          );
        })
        .map((item) => ({
          sourceUri: item.sourceUri,
          city: item.city,
          country: item.country,
          takenAt: item.takenAt ?? null,
        })),
      latitude: representative.latitude,
      longitude: representative.longitude,
      markerUri:
        representative.thumbnailUri &&
        representative.thumbnailUri !== FALLBACK_MARKER_URI
          ? representative.thumbnailUri
          : FALLBACK_MARKER_URI,
      city: representative.city,
      country: representative.country,
      takenAt: representative.takenAt,
      count,
      isCluster: count > 1,
      renderMode: "representative" as const,
    };
  });
}
type Marker = ReturnType<typeof buildMapMarkers>[number];
export function pickMapThumbnails(
  displayMarkers: Marker[],
  mapZoom: number,
  effectiveBounds: ViewportBounds,
  coordinatesReady: boolean,
) {
  if (!coordinatesReady || !effectiveBounds || displayMarkers.length === 0)
    return [];

  const zoom = mapZoom || 2;
  const budget =
    zoom >= 16
      ? MAP_MARKER_THUMBNAIL_HIGH_BUDGET
      : zoom >= 15
        ? MAP_MARKER_THUMBNAIL_MID_BUDGET
        : MAP_MARKER_THUMBNAIL_LOW_BUDGET;
  const takenValues = displayMarkers
    .map((marker) => Number(marker.takenAt))
    .filter((value) => Number.isFinite(value));
  const minTaken =
    takenValues.length > 0 ? Math.min(...takenValues) : Number.NaN;
  const maxTaken =
    takenValues.length > 0 ? Math.max(...takenValues) : Number.NaN;
  const latSpan = Math.max(
    0.000001,
    effectiveBounds.north - effectiveBounds.south,
  );
  const lngSpan = Math.max(
    0.000001,
    effectiveBounds.west <= effectiveBounds.east
      ? effectiveBounds.east - effectiveBounds.west
      : 180 - effectiveBounds.west + (effectiveBounds.east + 180),
  );

  const scoreMarker = (marker: (typeof displayMarkers)[number]) => {
    const latNorm = Math.min(
      1,
      Math.max(0, (Number(marker.latitude) - effectiveBounds.south) / latSpan),
    );
    const lngAdjusted = normalizeLongitudeForBounds(
      Number(marker.longitude),
      effectiveBounds,
    );
    const lngBase = effectiveBounds.west;
    const lngNorm = Math.min(1, Math.max(0, (lngAdjusted - lngBase) / lngSpan));
    const dx = latNorm - 0.5;
    const dy = lngNorm - 0.5;
    const centerScore = 1 - Math.min(1, Math.sqrt(dx * dx + dy * dy) * 1.35);
    const takenAt = Number(marker.takenAt);
    const recencyScore = Number.isFinite(takenAt)
      ? Math.max(
          0,
          Math.min(1, (takenAt - minTaken) / Math.max(1, maxTaken - minTaken)),
        )
      : 0.5;
    const clusterPenalty =
      marker.count > 1 ? Math.min(0.45, (marker.count - 1) * 0.12) : 0;
    return centerScore * 2.2 + recencyScore - clusterPenalty;
  };

  return displayMarkers
    .filter((marker) => marker.markerUri === FALLBACK_MARKER_URI)
    .map((marker) => ({ marker, score: scoreMarker(marker) }))
    .sort((left, right) => right.score - left.score)
    .slice(0, budget)
    .map(({ marker }) => marker);
}
export function diffMapMarkers(
  previous: ReadonlyMap<string, Marker> | null,
  markersByUri: ReadonlyMap<string, Marker>,
) {
  const removed: string[] = [];
  previous?.forEach((_, key) => {
    if (!markersByUri.has(key)) removed.push(key);
  });
  const changed: {
    sourceUri: string;
    latitude: number;
    longitude: number;
    markerUri: string;
    count: number;
  }[] = [];
  for (const [sourceUri, marker] of markersByUri) {
    const old = previous?.get(sourceUri);
    const { latitude, longitude, markerUri, count } = marker;
    if (
      old &&
      old.latitude === latitude &&
      old.longitude === longitude &&
      old.markerUri === markerUri &&
      old.count === count
    )
      continue;
    changed.push({ sourceUri, latitude, longitude, markerUri, count });
  }
  return { changed, removed };
}
