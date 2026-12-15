import path from 'node:path'

import js from '@eslint/js'
import { plugin as shadcn } from '@shadcn/lint'
import stylistic from '@stylistic/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

import { bottomBarAllowlist, bottomBarSelectors } from './scripts/bottom-bar-guard.mjs'
import { clientSettingGuard } from './scripts/client-settings-guard.mjs'
import { listFilterExemptions, listFilterSelectors } from './scripts/list-filter-guard.mjs'
import { bottomSheetSelector, modalImportPatterns, withModalGuard } from './scripts/modal-guard.mjs'
import { headerBrandGuardedFiles, headerBrandImportPattern, pageHeaderInternalImportPattern, pageHeaderOwnerFiles, pageShellSelectors } from './scripts/page-shell-guard.mjs'
import { quiPlugin } from './scripts/qui-plugin.mjs'

const copyGroupImportPattern = {
  regex: '(^|/)copy-groups$',
  importNames: ['summarizeCopyGroups', 'countTickedCopies'],
  message: 'Both Layouts read a Copy group through one hook. Use useCopyGroupRows from "@/hooks/useCopyGroupRows" instead.',
}

const torrentListImportPatterns = [{
  regex: '(^|/)useTorrentsList$',
  allowTypeImports: true,
  message: 'Use useTorrentListController from "@/hooks/useTorrentListController" instead.',
}, {
  regex: '(^|/)torrent-table/(useBulkActionWrappers|useCrossSeedOrchestration|useFilterLifecycle)$',
  message: 'The list controller owns this. Use useTorrentListController from "@/hooks/useTorrentListController" instead.',
}, copyGroupImportPattern]

const incognitoFakeValuesImportPattern = {
  regex: '(^|/)incognito/fake-values$',
  message: 'Show a value that Incognito mode hides through useIncognito from "@/lib/incognito".',
}

const toasterImportPattern = {
  regex: '^sonner$',
  importNames: ['Toaster', 'useSonner'],
  message: 'Mount toasts through Toaster from "@/components/ui/sonner". It draws each toast and keeps the recent messages.',
}

const radixDialogImportPattern = {
  regex: '^@radix-ui/react-(alert-)?dialog$',
  allowTypeImports: true,
  message: 'Use @/components/ui/dialog or @/components/ui/alert-dialog.',
}

const bulkActionModuleMessage = 'The bulk action module in @/components/torrents/bulk-actions owns the Bulk actions. Send a pick with useBulkActions from "@/components/torrents/bulk-actions/bulk-actions-context" instead.'

const bulkActionDialogImportPattern = {
  regex: '(^|/)(TorrentDialogs|DeleteTorrentDialog)$',
  importNames: [
    'DeleteTorrentDialog',
    'TagEditorDialog',
    'SetCategoryDialog',
    'CreateAndAssignCategoryDialog',
    'SetLocationDialog',
    'LocationWarningDialog',
    'ShareLimitDialog',
    'SpeedLimitsDialog',
    'SetCommentDialog',
    'TmmConfirmDialog',
    'RenameTorrentDialog',
  ],
  message: bulkActionModuleMessage,
}

const runHistoryMessage = 'Only @/components/run-history shows runs and asks for Run results.'
const runHistoryImportPatterns = [
  { regex: '(^|/)run-history/(RunRow|RunDialog)$', message: runHistoryMessage },
  { regex: '(^|/)run-history/queries$', importNames: ['runResultsQuery'], message: runHistoryMessage },
]
const runResultsRestrictions = ['listCrossSeedRunResults', 'listCrossSeedSearchRunResults'].map(property => ({ object: 'api', property, message: runHistoryMessage }))

const bulkActionModuleFiles = ['src/components/torrents/bulk-actions/**']
const bulkActionCallerFiles = [
  ...bulkActionModuleFiles,
  'src/components/torrents/TorrentDetailsPanel.tsx',
  'src/components/torrents/filter-sidebar/useFilterItemManagement.ts',
  'src/lib/__tests__/api.torrents.test.ts',
  'src/lib/__tests__/api.mutations.test.ts',
  'src/components/torrents/table/__tests__/TorrentTableOptimized.smoke.test.tsx',
]

const bulkActionRestriction = {
  object: 'api',
  property: 'bulkAction',
  message: bulkActionModuleMessage,
}

const tabTitleRestriction = {
  object: 'document',
  property: 'title',
  message: 'The tab title module in @/hooks/useTabTitle owns the browser tab title. Give the route its title in staticData, and pass the page detail or the speeds with usePageTitle from "@/hooks/usePageTitle" instead.',
}

const tabTitleModuleFiles = ['src/hooks/useTabTitle.ts', 'src/hooks/useTabTitle.test.tsx']

const gazelleSiteMessage = 'The backend owns the RED/OPS site table. Read the sites from useSitePickSources in @/lib/site-pick or the gazellePlan of a search.'
const sitePickMessage = 'The Site pick module in @/lib/site-pick owns which sites a search can ask (ADR 0098). Read the Torznab indexers and the RED/OPS sites with useSitePickOptions or useSitePickSources from "@/lib/site-pick", and turn a picked value into a request with sitePickChange or sitePickFromIds.'
const sitePickRestrictions = ['listTorznabIndexers', 'getCrossSeedGazelleSites'].map(property => ({ object: 'api', property, message: sitePickMessage }))
const sitePickOwnerFiles = ['src/lib/site-pick.ts', 'src/components/indexers/**', 'src/pages/Search.tsx', '**/*.test.{ts,tsx}', '**/__tests__/**']
const gazelleSiteDomains = '/orpheus\\.network|opsfet\\.ch|flacsfor\\.me|redacted\\.sh/i'
const gazelleSiteSelectors = [
  { selector: 'Literal[regex.pattern=/orpheus|opsfet|flacsfor|redacted/i]', message: gazelleSiteMessage },
  { selector: `Literal[value=${gazelleSiteDomains}]`, message: gazelleSiteMessage },
  { selector: `TemplateElement[value.raw=${gazelleSiteDomains}]`, message: gazelleSiteMessage },
]

const settingsKitMessage = 'Settings builds on the kit in @/components/kit: Section for a card, Editor for a form in a dialog or a sheet, ConfirmDialog for a question before a step. Read src/components/kit/AGENTS.md.'

const settingsKitImportPatterns = [{
  regex: '(^|/)ui/(card|sheet)$',
  allowTypeImports: true,
  message: settingsKitMessage,
}]

const settingsFiles = [
  'src/pages/Settings.tsx',
  'src/components/settings/**',
  'src/components/instances/*.{ts,tsx}',
  'src/components/indexers/**',
  'src/components/display-profiles/**',
  'src/components/themes/**',
]

const settingsKitAllowlist = [
  'src/components/settings/RestartOverlay.tsx',
  'src/components/themes/CustomThemeEditor.tsx',
]

const rawTextFieldSelectors = [{
  selector: [
    'JSXOpeningElement[name.name=/^(input|textarea)$/]',
    ':not(:has(JSXAttribute[name.name="type"] > Literal[value=/^(checkbox|radio|file|hidden|range|color)$/]))',
    ':not(:has(JSXAttribute[name.name="autoComplete"] > Literal[value=/(^|\\s)(username|current-password|new-password|one-time-code)(\\s|$)/]))',
    ':not(:has(JSXSpreadAttribute > CallExpression[callee.name="passwordManagerAttributes"]))',
  ].join(''),
  message: 'Use Input or Textarea from @/components/ui, which keep the password managers away. For a raw text field, spread passwordManagerAttributes() from @/lib/password-manager.',
}]

const tooltipDelaySelector = {
  selector: 'JSXAttribute[name.name="delayDuration"]',
  message: 'Every tooltip opens after the delay of TooltipProvider in @/components/ui/tooltip. Leave out delayDuration.',
}
const tooltipProviderSelector = {
  selector: 'JSXOpeningElement[name.name="TooltipProvider"]',
  message: 'App renders the one TooltipProvider. Leave out this provider, so that its tooltips open after the app-wide delay.',
}

const without = (items, excluded) => items.filter(item => !excluded.includes(item))

const allImportPatterns = [...torrentListImportPatterns, radixDialogImportPattern, bulkActionDialogImportPattern, incognitoFakeValuesImportPattern, toasterImportPattern, pageHeaderInternalImportPattern, ...modalImportPatterns, ...runHistoryImportPatterns]
const allPropertyRestrictions = [bulkActionRestriction, tabTitleRestriction, ...runResultsRestrictions, ...sitePickRestrictions]
const allSyntaxSelectors = [...gazelleSiteSelectors, ...rawTextFieldSelectors, ...bottomBarSelectors, ...listFilterSelectors, tooltipDelaySelector, tooltipProviderSelector, bottomSheetSelector]
const uiSyntaxExcluded = [...rawTextFieldSelectors, ...bottomBarSelectors, ...listFilterSelectors]
const bottomBarExemptSelectors = without(allSyntaxSelectors, bottomBarSelectors)
const pageSelectors = [
  ...allSyntaxSelectors,
  ...pageShellSelectors,
]

const layers = ['types', 'utils', 'config', 'i18n', 'lib', 'contexts', 'hooks', 'components', 'layouts', 'pages', 'routes']

const effectHooks = {
  'src/hooks/useCloseOnBack.ts': 'Routes browser close requests to the top open panel.',
  'src/hooks/useCommandOwner.ts': 'Registers a Command owner with the shortcut listener while the owner is mounted.',
  'src/hooks/useCrossSeedFilter.ts': 'Discards a pending cross-seed filter when the user leaves the instance.',
  'src/hooks/useDebounce.ts': 'Gives a value after it has stayed the same for a delay.',
  'src/hooks/useDelayedVisibility.ts': 'Says when the tab has been hidden for a delay.',
  'src/hooks/useInstanceLayout.ts': 'Tells the app shell which instance the open page shows.',
  'src/hooks/useLastDayPeriod.ts': 'Gives the last 24 hours, and moves them on after each history write while the tab is visible.',
  'src/hooks/useNow.ts': 'Gives the time, and renders again each minute.',
  'src/hooks/usePageTitle.ts': 'Passes the title detail and the speeds of the open page to the tab title.',
  'src/hooks/useShortcutListener.ts': 'Attaches the window keydown listener for keyboard shortcuts while the app shell is mounted.',
  'src/hooks/useTabTitle.ts': 'Writes the browser tab title.',
  'src/components/support/useFirstDueTime.ts': 'Stores the first due time of the support reminder once the client settings have loaded and the setup time of the server is known.',
  'src/components/torrents/useTorrentEntryCommands.ts': 'Cancels the lookup of a selected torrent when the list or selection changes.',
  'src/hooks/useToastCenter.ts': 'Runs the clock of each toast on screen, and forgets the toasts when Incognito mode turns on.',
  'src/hooks/useBrowserErrors.ts': 'Collects browser errors for Problem reports outside Incognito mode and clears them on cleanup.',
  'src/hooks/useWorkflowPreview.ts': 'Cancels the pending preview when the user leaves the workflow editor or overview.',
  'src/components/themes/useCheckoutReturn.ts': 'Answers the return from the checkout page once: shows the result, opens the Add license dialog after a payment, and clears the checkout from the address.',
}

export default withModalGuard(tseslint.config([
  globalIgnores(['dist', '@web/pnpm-lock.yaml', 'vite.config.ts']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      '@stylistic': stylistic,
      'react-hooks': reactHooks,
    },
    rules: {
      '@stylistic/quotes': ['error', 'double'],
      '@stylistic/comma-dangle': [
        'error',
        {
          arrays: 'always-multiline',
          objects: 'always-multiline',
          imports: 'never',
          exports: 'always-multiline',
          functions: 'never',
        },
      ],
      '@stylistic/indent': ['error', 2, { 'SwitchCase': 1 }],
      '@stylistic/no-trailing-spaces': ['error'],
      '@stylistic/object-curly-spacing': ['error', 'always'],
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      '@typescript-eslint/no-explicit-any': 'error',
      'linebreak-style': ['error', 'unix'],
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: allImportPatterns }],
    },
  },
  {
    files: [
      'src/hooks/useTorrentListController.ts',
      'src/hooks/useTorrentListController.test.tsx',
      'src/hooks/useTorrentsList.test.tsx',
    ],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, torrentListImportPatterns) }],
    },
  },
  {
    files: [...bulkActionModuleFiles, 'src/components/torrents/{TorrentDialogs,TorrentDialogs.panel,TorrentDialogs.lookup,DeleteTorrentDialog}.test.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [bulkActionDialogImportPattern]) }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': ['error', ...allPropertyRestrictions],
    },
  },
  {
    files: bulkActionCallerFiles,
    rules: {
      'no-restricted-properties': ['error', ...without(allPropertyRestrictions, [bulkActionRestriction])],
    },
  },
  {
    files: sitePickOwnerFiles,
    ignores: bulkActionCallerFiles,
    rules: {
      'no-restricted-properties': ['error', ...without(allPropertyRestrictions, sitePickRestrictions)],
    },
  },
  {
    files: tabTitleModuleFiles,
    rules: {
      'no-restricted-properties': ['error', ...without(allPropertyRestrictions, [tabTitleRestriction])],
    },
  },
  {
    files: ['src/components/run-history/**'],
    rules: {
      'no-restricted-properties': ['error', ...without(allPropertyRestrictions, runResultsRestrictions)],
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, runHistoryImportPatterns) }],
    },
  },
  {
    files: ['src/hooks/useCopyGroupRows.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [copyGroupImportPattern]) }],
    },
  },
  {
    files: ['src/components/ui/{dialog,alert-dialog,sheet}.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [radixDialogImportPattern]) }],
    },
  },
  {
    files: ['src/components/ui/sonner.tsx'],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [toasterImportPattern]) }],
    },
  },
  {
    files: ['src/lib/incognito/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [incognitoFakeValuesImportPattern]) }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**'],
    rules: {
      'no-restricted-syntax': ['error', ...allSyntaxSelectors],
    },
  },
  {
    files: ['src/components/ui/**'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...without(allSyntaxSelectors, uiSyntaxExcluded)],
    },
  },
  {
    files: ['src/components/ui/tooltip.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...without(allSyntaxSelectors, [...uiSyntaxExcluded, tooltipDelaySelector, tooltipProviderSelector])],
    },
  },
  {
    files: ['src/App.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...without(allSyntaxSelectors, [tooltipProviderSelector])],
    },
  },
  {
    files: ['src/components/layout/Sidebar.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...without(allSyntaxSelectors, [tooltipDelaySelector])],
    },
  },
  {
    files: ['src/components/ui/SystemNoticeList.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...without(allSyntaxSelectors, [...uiSyntaxExcluded, tooltipDelaySelector])],
    },
  },
  {
    files: Object.keys(bottomBarAllowlist),
    rules: {
      'no-restricted-syntax': ['error', ...bottomBarExemptSelectors],
    },
  },
  {
    files: settingsFiles,
    ignores: settingsKitAllowlist,
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [...allImportPatterns, ...settingsKitImportPatterns],
      }],
    },
  },
  {
    files: ['src/pages/*.tsx'],
    ignores: ['**/*.test.tsx', 'src/pages/{Login,NotFound,Setup,Torrents}.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...pageSelectors],
    },
  },
  ...listFilterExemptions([
    { match: file => file.startsWith('src/pages/'), selectors: pageSelectors },
    { match: file => file in bottomBarAllowlist, selectors: bottomBarExemptSelectors },
    { match: () => true, selectors: allSyntaxSelectors },
  ]),
  ...clientSettingGuard,
  {
    files: ['scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    plugins: { qui: quiPlugin },
    rules: {
      'qui/disable-reason': 'error',
      'qui/no-comments': 'error',
      'qui/no-native-title': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**', 'src/components/ui/table.tsx'],
    rules: {
      'qui/no-raw-table': 'error',
    },
  },
  {
    files: ['**/*.test.{ts,tsx}', '**/__tests__/**/*.{ts,tsx}'],
    rules: {
      'qui/no-partial-media-query-mock': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**', 'src/utils/themeLook.ts'],
    rules: {
      'qui/theme-look': 'error',
    },
  },
  {
    files: ['src/**/*.generated.ts'],
    rules: {
      'qui/no-comments': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx,js,jsx}'],
    ignores: ['**/*.test.{ts,tsx,js,jsx}', '**/__tests__/**', 'src/test/**', 'src/lib/shortcuts/listener.ts'],
    rules: {
      'qui/no-key-listener': 'error',
    },
  },
  {
    files: ['src/components/torrents/{TorrentContextMenu,QueueSubmenu,TorrentManagementBar}.tsx'],
    rules: {
      'qui/no-action-handler': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**', ...Object.keys(effectHooks)],
    rules: {
      'qui/no-direct-effect': 'error',
    },
  },
  {
    files: Object.keys(effectHooks),
    rules: {
      'qui/effect-hook-shape': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      'qui/button-icon-size': 'error',
      'qui/entry-files': ['error', { root: path.join(import.meta.dirname, 'src'), features: 'components' }],
      'qui/layer-order': ['error', { root: path.join(import.meta.dirname, 'src'), layers }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'qui/incognito-screen': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**', 'src/test/**'],
    plugins: { shadcn },
    settings: {
      shadcn: {
        note: 'Ask the maintainer before you add an option to a primitive.',
        ui: '@/components/ui',
      },
    },
    rules: {
      'shadcn/no-arbitrary-values': ['error', { allow: ['layout'] }],
      'shadcn/no-restyle': ['error', {
        deny: [],
        contracts: [{
          pattern: '^(Button|Badge|Label)$',
          allow: ['layout'],
          message: { typography: '"{{className}}" is not allowed on <{{component}}>: <{{component}}> owns its {{category}}. Use a size: {{sizes}}.' },
        }],
      }],
      'shadcn/no-raw-colors': 'error',
      'shadcn/no-unknown-classes': ['error', { allow: ['ss-*', 'fi', 'toaster'] }],
      'shadcn/require-static-classes': 'error',
    },
  },
  {
    files: ['src/components/{ui,kit}/**/*.{ts,tsx}'],
    rules: {
      'shadcn/no-arbitrary-values': 'off',
      'shadcn/no-restyle': 'off',
      'shadcn/require-static-classes': 'off',
    },
  },
  {
    files: pageHeaderOwnerFiles,
    rules: {
      'no-restricted-imports': ['error', { patterns: without(allImportPatterns, [pageHeaderInternalImportPattern]) }],
    },
  },
  {
    files: headerBrandGuardedFiles,
    rules: {
      'no-restricted-imports': ['error', { patterns: [...without(allImportPatterns, [pageHeaderInternalImportPattern]), headerBrandImportPattern] }],
    },
  },
  {
    files: ['src/components/ui/Logo.tsx'],
    rules: {
      'shadcn/no-raw-colors': 'off',
    },
  },
]))
