/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

const tintColorLight = '#0a7ea4';
const tintColorDark = '#fff';

export const filterPresetColors = {
  /* 2026.12.01 선택된 프리셋: 진한 남색 배경 → 연한 파랑 배경(필터 아이콘과 같은 색) + #2B7FFF 글자·얇은 테두리 — Search 그라데이션과 겹치지 않게 by yen */
  selected: '#DBE9FF',
  selectedPressed: '#C9DDFF',
  selectedText: '#2B7FFF',
  selectedBorder: '#2B7FFF',
  idle: '#F2F4F8',
  idlePressed: '#E7EEFF',
  idleText: '#344054',
};

export const Colors = {
  light: {
    text: '#11181C',
    background: '#fff',
    tint: tintColorLight,
    icon: '#687076',
    tabIconDefault: '#687076',
    tabIconSelected: tintColorLight,
    selected:"#007bff"
  },
  dark: {
    text: '#ECEDEE',
    background: '#151718',
    tint: tintColorDark,
    icon: '#9BA1A6',
    tabIconDefault: '#9BA1A6',
    tabIconSelected: tintColorDark,
    selected:"#007bff"
  },
};
