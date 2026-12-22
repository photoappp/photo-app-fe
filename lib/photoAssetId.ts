/* 2026.05.27 ph:// URI 변형(/L0/001, query)을 안전하게 정규화해 iOS/Android 혼합 경로에서도 같은 assetId로 조회되게 보강 by June */
export const getAssetIdFromPhUri = (uri: string): string | null => {
  if (!uri?.startsWith("ph://")) return null;
  const raw = uri.slice("ph://".length);
  const withoutQuery = raw.split("?")[0];
  const normalized = withoutQuery.split("/")[0];
  return normalized || null;
};
