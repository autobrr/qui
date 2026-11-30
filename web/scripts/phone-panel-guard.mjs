const phonePanelMessage = 'A phone drawer or bottom sheet builds on BottomSheet or ResponsiveDialog from @/components/kit/ResponsiveDialog, which own its side and home-bar padding. Read src/components/kit/AGENTS.md. A panel that cannot goes in phonePanelAllowlist in web/scripts/phone-panel-guard.mjs, with the reason as its value.'

export const drawerImportPatterns = [{
  regex: '(^|/)ui/drawer$',
  allowTypeImports: true,
  message: phonePanelMessage,
}, {
  regex: '^vaul$',
  allowTypeImports: true,
  message: phonePanelMessage,
}]

export const bottomSheetSelector = {
  selector: 'JSXOpeningElement[name.name="SheetContent"] > JSXAttribute[name.name="side"]:not([value.value=/^(left|right|top)$/])',
  message: phonePanelMessage,
}

const phonePanelAllowlist = {
  'src/components/kit/ResponsiveDialog.tsx': 'The module.',
  'src/components/ui/drawer.tsx': 'The primitive that the module wraps.',
  'src/components/ui/drawer.test.tsx': 'The test of the primitive.',
  'src/components/ui/responsive-command-popover.tsx': 'On a phone, the command picker runs its search field and its list edge to edge.',
  'src/components/themes/CustomThemeEditor.tsx': 'The theme editor stays open without a modal beside the page that it previews, and its CSS field fills the sheet.',
  'src/components/torrents/mobile-actions/MobileTorrentActionsSheet.tsx': 'The actions sheet puts a back button before its title.',
}

export function phonePanelExemptions(importPatterns, syntaxSelectors) {
  const files = Object.keys(phonePanelAllowlist)
  return [
    {
      files,
      rules: { 'no-restricted-imports': ['error', { patterns: importPatterns }] },
    },
    {
      files,
      ignores: ['**/*.test.{ts,tsx}', 'src/components/ui/**'],
      rules: { 'no-restricted-syntax': ['error', ...syntaxSelectors] },
    },
  ]
}
