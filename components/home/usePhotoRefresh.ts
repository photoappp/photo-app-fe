import { useCallback, useEffect, useState, type RefObject } from "react";
type Reload = () => Promise<void>;
export function usePhotoRefresh({
  reloadPhotosForFilter,
  reloadPhotosForFilterRef,
  pendingReloadVisible,
  requestInFlightRef,
  pendingReloadRef,
  setPendingReloadVisible,
}: {
  reloadPhotosForFilter: Reload;
  reloadPhotosForFilterRef: RefObject<Reload>;
  pendingReloadVisible: boolean;
  requestInFlightRef: RefObject<boolean>;
  pendingReloadRef: RefObject<boolean>;
  setPendingReloadVisible: (pending: boolean) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);

  /** 2026.03.26 수정 By June */
  const reloadPhotos = useCallback(async () => {
    await reloadPhotosForFilter();
  }, [reloadPhotosForFilter]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reloadPhotos();
    } finally {
      setRefreshing(false);
    }
  }, [reloadPhotos]);
  /** 2026.03.03 사진 삭제 등으로 데이터 갱신 발생 시 새로고침 관련 추가 By June END */

  /* 2026.04.15 reloadPhotosForFilter의 최신 구현을 ref에 동기화해 effect 의존성 루프 없이 최신 로직을 호출하기 위해 추가 by June */
  useEffect(() => {
    reloadPhotosForFilterRef.current = reloadPhotosForFilter;
  }, [reloadPhotosForFilter, reloadPhotosForFilterRef]);

  useEffect(() => {
    if (!pendingReloadVisible) return;
    if (requestInFlightRef.current) return;

    pendingReloadRef.current = false;
    setPendingReloadVisible(false);
    void reloadPhotosForFilterRef.current();
  }, [
    pendingReloadVisible,
    requestInFlightRef,
    pendingReloadRef,
    reloadPhotosForFilterRef,
    setPendingReloadVisible,
  ]);

  return { refreshing, onRefresh };
}
