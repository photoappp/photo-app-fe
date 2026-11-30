import type { MediaKind } from "@/lib/db/photoMetadataDb";

export type Photo = {
  uri: string;
  assetId?: string;
  takenAt?: number | null; // optional
  city?: string;
  /* 2026.10.12 오프라인 근사 도시(영문, Natural Earth 7,341개) — 정밀 city가 캐시되기 전 표시/필터 폴백 by Claude */
  cityApprox?: string;
  /* 2026.10.12 좌표 조회가 이미 끝난 사진(= DB에 좌표 또는 'GPS 없음' 표시가 있음) — 무의미한 재조회 방지 by Claude */
  coordsChecked?: boolean;
  country?: string;
  countryCode?: string;
  /* 2026.11.04 사진/스크린샷 세그먼트 필터용 by yen */
  isScreenshot?: boolean;
  /* 2026.11.15 Photos/Screenshots/Others 판별 결과(DB 경로에서 채움, 없으면 isScreenshot 기준) by yen */
  mediaKind?: MediaKind;
  location?: {
    latitude: string | number;
    longitude: string | number;
  } | null;
};
