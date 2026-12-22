//  components/context/UserDataContext.tsx
import {
  createContext,
  useContext,
  useState,
  ReactNode,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

interface UserData {
  startDate: string;
  dateSearchCount: number;
  timeSearchCount: number;
  locationSearchCount: number;
  totalPhotos: number;
}

interface UserDataContextType {
  userData: UserData;
  incrementDateFilter: () => void;
  incrementTimeFilter: () => void;
  incrementLocationFilter: () => void;
  updateTotalPhotos: (count: number) => void;
}

const defaultUserData: UserData = {
  startDate: "-",
  dateSearchCount: 0,
  timeSearchCount: 0,
  locationSearchCount: 0,
  totalPhotos: 0,
};

const STORAGE_KEY = "userData";

const UserDataContext = createContext<UserDataContextType | undefined>(
  undefined,
);

export const UserDataProvider = ({ children }: { children: ReactNode }) => {
  const [userData, setUserData] = useState<UserData>(defaultUserData);

  useEffect(() => {
    let disposed = false;
    async function loadUserData() {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (disposed) return;
        const saved: Partial<UserData> = raw ? JSON.parse(raw) : {};
        const startDate =
          saved.startDate && saved.startDate !== "-"
            ? saved.startDate
            : new Date().toISOString().split("T")[0];
        // Include any searches applied while the initial read was pending.
        setUserData((prev) => ({
          ...prev,
          startDate,
          dateSearchCount: (saved.dateSearchCount ?? 0) + prev.dateSearchCount,
          timeSearchCount: (saved.timeSearchCount ?? 0) + prev.timeSearchCount,
          locationSearchCount:
            (saved.locationSearchCount ?? 0) + prev.locationSearchCount,
        }));
      } catch (error) {
        console.error("Failed to load user data:", error);
      }
    }
    void loadUserData();
    return () => {
      disposed = true;
    };
  }, []);

  const { startDate, dateSearchCount, timeSearchCount, locationSearchCount } =
    userData;
  useEffect(() => {
    if (startDate === "-") return;
    void AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        startDate,
        dateSearchCount,
        timeSearchCount,
        locationSearchCount,
      }),
    ).catch((error) => console.error("Failed to save user data:", error));
  }, [startDate, dateSearchCount, timeSearchCount, locationSearchCount]);

  /* 2026.04.15 날짜 필터 카운트 함수의 참조 안정성을 보장해 Maximum update depth 루프를 방지하기 위해 useCallback 적용 by June */
  const incrementDateFilter = useCallback(() => {
    setUserData((prev) => ({
      ...prev,
      dateSearchCount: prev.dateSearchCount + 1,
    }));
  }, []);

  /* 2026.04.15 시간 필터 카운트 함수의 참조 안정성을 보장해 불필요한 effect 재실행을 방지하기 위해 useCallback 적용 by June */
  const incrementTimeFilter = useCallback(() => {
    setUserData((prev) => ({
      ...prev,
      timeSearchCount: prev.timeSearchCount + 1,
    }));
  }, []);

  /* 2026.04.15 위치 필터 카운트 함수의 참조 안정성을 보장해 필터 effect 루프를 차단하기 위해 useCallback 적용 by June */
  const incrementLocationFilter = useCallback(() => {
    setUserData((prev) => ({
      ...prev,
      locationSearchCount: prev.locationSearchCount + 1,
    }));
  }, []);

  /* 2026.04.15 전체 사진 수 업데이트 함수 참조를 안정화해 context 리렌더 파급을 최소화하기 위해 useCallback 적용 by June */
  const updateTotalPhotos = useCallback((count: number) => {
    setUserData((prev) => ({ ...prev, totalPhotos: count }));
  }, []);

  /* 2026.04.15 Provider value 객체를 메모이징해 함수 참조 안정화 효과가 실제 소비 컴포넌트까지 전달되도록 보장하기 위해 추가 by June */
  const contextValue = useMemo(
    () => ({
      userData,
      incrementDateFilter,
      incrementTimeFilter,
      incrementLocationFilter,
      updateTotalPhotos,
    }),
    [
      userData,
      incrementDateFilter,
      incrementTimeFilter,
      incrementLocationFilter,
      updateTotalPhotos,
    ],
  );

  return (
    <UserDataContext.Provider value={contextValue}>
      {children}
    </UserDataContext.Provider>
  );
};

export const useUserData = (): UserDataContextType => {
  const context = useContext(UserDataContext);
  if (!context) {
    throw new Error("useUserData must be used within UserDataProvider");
  }
  return context;
};
