import { useColorScheme } from 'react-native';

/** Same design tokens as the web app (apps/web/src/app/globals.css). */
const light = {
  bg: '#f7f7fb',
  surface: '#ffffff',
  text: '#14141f',
  muted: '#5b5b72',
  border: '#e3e3ee',
  accent: '#6c4cf5',
  accentContrast: '#ffffff',
  danger: '#c62828',
};
const dark: typeof light = {
  bg: '#0d0d17',
  surface: '#171726',
  text: '#f1f1fa',
  muted: '#a3a3bd',
  border: '#2a2a40',
  accent: '#9b85ff',
  accentContrast: '#0d0d17',
  danger: '#ff6b6b',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}
