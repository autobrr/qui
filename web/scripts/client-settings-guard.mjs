const clientSettingMessage = 'Read and write a UI preference with useClientSetting (or readClientSetting outside React) from "@/lib/client-settings". It maps the key to the active Display profile. A direct localStorage call skips that, so every profile shares the value.'

const clientSettingInternals = { regex: '(^|/)client-settings/', message: clientSettingMessage }

const clientSettingAllowlist = [
  'src/lib/client-settings/**',
  'src/lib/theme-storage.ts',
  'src/lib/boot-cache.ts',
  'src/lib/boot-prefetch.ts',
  'src/hooks/useThemeSettingsSync.ts',
  'src/lib/protocol-handler.ts',
  'src/i18n/index.ts',
  'src/hooks/useClientSettingsSync.ts',
  'src/lib/dateTimeUtils.ts',
  'src/hooks/usePersistedDeleteFiles.ts',
  'src/hooks/usePersistedThemeVariation.ts',
  'src/components/problem-reports/draft.ts',
]

export const clientSettingGuard = [
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/client-settings/**'],
    rules: { '@typescript-eslint/no-restricted-imports': ['error', { patterns: [clientSettingInternals] }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**', ...clientSettingAllowlist],
    rules: {
      'no-restricted-globals': ['error', {
        globals: [{ name: 'localStorage', message: clientSettingMessage }],
        checkGlobalObject: true,
      }],
      '@typescript-eslint/no-restricted-imports': ['error', {
        patterns: [{ regex: '(^|/)client-settings$', importNames: ['readRaw', 'writeRaw'], message: clientSettingMessage }, clientSettingInternals],
      }],
    },
  },
]
