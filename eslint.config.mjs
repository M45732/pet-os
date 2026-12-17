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

// MASTER_PROMPT 0.8: clock, randomness and IDs are injected in the domain core.
const NONDETERMINISM = [
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message: 'inject a Clock instead of Date.now() (MASTER_PROMPT 0.8)',
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'inject a Clock instead of new Date() (MASTER_PROMPT 0.8)',
  },
  {
    selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
    message: 'inject a random source instead of Math.random() (MASTER_PROMPT 0.8)',
  },
  {
    selector: "CallExpression[callee.property.name='randomUUID']",
    message: 'inject an ID generator instead of randomUUID() (MASTER_PROMPT 0.8)',
  },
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
  {
    files: ['packages/core/**/*.ts', 'packages/protocol/**/*.ts'],
    ignores: ['**/*.test.ts', 'packages/core/src/shared/clock.ts'],
    rules: { 'no-restricted-syntax': ['error', ...NONDETERMINISM] },
  },
  ...nextVitals.map((c) => ({ ...c, files: ['apps/web/**/*.{ts,tsx}'] })),
  {
    files: ['apps/web/**/*.{ts,tsx}'],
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
