import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const FRAMEWORK_IMPORTS = [
  {
    group: ['react', 'react-dom', 'react/*', 'react-native', 'react-native/*'],
    message: 'core is framework-free (ADR 0012)',
  },
  {
    group: ['next', 'next/*', 'expo', 'expo-*', '@tauri-apps/*'],
    message: 'core is framework-free (ADR 0012)',
  },
  { group: ['@supabase/*'], message: 'no Supabase client in the domain core (MASTER_PROMPT 5.1)' },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/.expo/**',
      '**/.expo-export-check/**',
      '**/coverage/**',
      '**/dist/**',
      '**/next-env.d.ts',
      '**/src-tauri/target/**',
      '**/src-tauri/gen/**',
      '**/expo-env.d.ts',
      'apps/mobile/babel.config.js',
      'apps/mobile/metro.config.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['packages/core/**/*.ts', 'packages/protocol/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: FRAMEWORK_IMPORTS }] },
  },
  ...nextVitals.map((c) => ({
    ...c,
    files: ['apps/web/**/*.{ts,tsx}', 'packages/settings-ui/**/*.{ts,tsx}'],
  })),
  {
    files: ['apps/web/**/*.{ts,tsx}', 'packages/settings-ui/**/*.{ts,tsx}'],
    settings: { next: { rootDir: 'apps/web' } },
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['apps/desktop/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
  },
);
