import type { Photo } from "@/types/Photo";
type MapCoordinate = Pick<Photo, "takenAt"> & {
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

/* 2026.12.18 지도 묶음을 화면 기준 격자(buildMapMarkers/pickMapThumbnails/getMapBounds)에서
   Leaflet.markercluster의 거리 기반 묶음으로 변경 — 격자는 이동/확대할 때마다 다시 나뉘어 사진이 사라지거나,
   한 칸에 한국·일본이 함께 들어가면 가장 최근 사진(예: 서울) 위치에만 표시되어 일본 사진이 처음에 보이지 않았음.
   이제 사진마다 마커를 두고 묶음은 지도(mapWebView) 안에서 화면 거리로 계산: 축소하면 묶음 중심에 최신 사진 + '+N',
   확대하면 나뉘고, 상세 줌부터는 거의 같은 위치의 사진만 묶여 사진이 계속 보임 by yen */
export const MAP_CLUSTER_RADIUS_PX = 72;
export const MAP_CLUSTER_DETAIL_ZOOM = 15;
export const MAP_CLUSTER_DETAIL_RADIUS_PX = 20;
/* 화면에 보이는 묶음 대표 사진 중 썸네일을 한 번에 요청하는 최대 개수(화면 중앙부터) */
export const MAP_MARKER_THUMBNAIL_REQUEST_MAX = 24;

/* 지도에 보내는 사진 한 장 — markerUri가 null이면 썸네일을 아직 만들지 않은 것(보이면 지도가 요청),
   FALLBACK_MARKER_URI면 만들지 못한 것(기본 점으로 표시하고 다시 요청하지 않음) */
export type MapPhoto = {
  sourceUri: string;
  latitude: number;
  longitude: number;
  takenAt: number | null;
  markerUri: string | null;
};

// Only evict reusable data URLs. Active markers keep their original image.
export class MarkerThumbnailCache {
  private entries = new Map<string, string>();
  private chars = 0;
  get(key: string) {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }
  delete(key: string) {
    const value = this.entries.get(key);
    if (value === undefined) return;
    this.entries.delete(key);
    this.chars -= value.length;
  }
  set(key: string, value: string) {
    this.delete(key);
    if (value.length > 2 * 1024 * 1024) return;
    this.entries.set(key, value);
    this.chars += value.length;
    while (this.entries.size > 128 || this.chars > 2 * 1024 * 1024)
      this.delete(this.entries.keys().next().value!);
  }
}

export function buildMapPhotos(
  coordinates: readonly MapCoordinate[],
  previous?: ReadonlyMap<string, MapPhoto> | null,
  cache?: Pick<ReadonlyMap<string, string>, "get">,
): Map<string, MapPhoto> {
  const photos = new Map<string, MapPhoto>();
  for (const coord of coordinates) {
    const takenAt = Number(coord.takenAt);
    photos.set(coord.sourceUri, {
      sourceUri: coord.sourceUri,
      latitude: coord.latitude,
      longitude: coord.longitude,
      takenAt: Number.isFinite(takenAt) ? takenAt : null,
      markerUri:
        coord.thumbnailUri ??
        previous?.get(coord.sourceUri)?.markerUri ??
        cache?.get(coord.sourceUri) ??
        null,
    });
  }
  return photos;
}

/* 이전에 보낸 사진과 비교해 바뀐 사진(새 사진·위치/날짜/썸네일 변경)과 빠진 사진만 지도에 전달 */
export function diffMapPhotos(
  previous: ReadonlyMap<string, MapPhoto> | null,
  photos: ReadonlyMap<string, MapPhoto>,
) {
  const removed: string[] = [];
  previous?.forEach((_, key) => {
    if (!photos.has(key)) removed.push(key);
  });
  const changed: MapPhoto[] = [];
  for (const [sourceUri, photo] of photos) {
    const old = previous?.get(sourceUri);
    if (
      old &&
      old.latitude === photo.latitude &&
      old.longitude === photo.longitude &&
      old.takenAt === photo.takenAt &&
      old.markerUri === photo.markerUri
    )
      continue;
    changed.push(photo);
  }
  return { changed, removed };
}

export function patchMarkerThumbnails(
  sent: Map<string, MapPhoto>,
  resolved: ReadonlyMap<string, string>,
) {
  const changed: MapPhoto[] = [];
  for (const [uri, markerUri] of resolved) {
    const photo = sent.get(uri);
    if (!photo || !markerUri || photo.markerUri === markerUri) continue;
    const next = { ...photo, markerUri };
    sent.set(uri, next);
    changed.push(next);
  }
  return changed;
}
