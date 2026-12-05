import { readFileSync } from 'node:fs'

const modalMessage = 'Open a modal through ResponsiveDialog from @/components/kit/ResponsiveDialog, with kind="quick" for an action, a picker, or a single field and kind="form" for a form, and ask a question before a step with ConfirmDialog from @/components/kit/ConfirmDialog. Read src/components/kit/AGENTS.md and docs/adr/0117-every-modal-goes-through-the-responsive-dialog-seam.md. A side panel takes SheetContent with side="left" or side="right".'

const dialogImportPatterns = [{
  regex: '(^|/)ui/(dialog|alert-dialog)$',
  allowTypeImports: true,
  message: modalMessage,
}, {
  regex: '(^|/)ui/command$',
  importNames: ['CommandDialog'],
  message: modalMessage,
}]

const drawerImportPatterns = [{
  regex: '(^|/)ui/drawer$',
  allowTypeImports: true,
  message: modalMessage,
}, {
  regex: '^vaul$',
  allowTypeImports: true,
  message: modalMessage,
}]

export const modalImportPatterns = [...dialogImportPatterns, ...drawerImportPatterns]

export const bottomSheetSelector = {
  selector: 'JSXOpeningElement[name.name="SheetContent"] > JSXAttribute[name.name="side"]:not([value.value=/^(left|right|top)$/])',
  message: modalMessage,
}

const lifts = {
  dialog: { imports: dialogImportPatterns, syntax: [] },
  drawer: { imports: drawerImportPatterns, syntax: [bottomSheetSelector] },
}

export const modalPermanentExceptions = {
  'src/components/ui/dialog.tsx': { lifts: ['dialog'], reason: 'The dialog primitive that ResponsiveDialog wraps.' },
  'src/components/ui/alert-dialog.tsx': { lifts: ['dialog'], reason: 'The alert dialog primitive that ResponsiveDialog wraps.' },
  'src/components/ui/alert-dialog.test.tsx': { lifts: ['dialog'], reason: 'The test of the alert dialog primitive.' },
  'src/components/ui/command.tsx': { lifts: ['dialog'], reason: 'The command primitive defines CommandDialog.' },
  'src/components/ui/drawer.tsx': { lifts: ['drawer'], reason: 'The drawer primitive that ResponsiveDialog wraps.' },
  'src/components/ui/drawer.test.tsx': { lifts: ['drawer'], reason: 'The test of the drawer primitive.' },
  'src/components/ui/responsive-command-popover.tsx': { lifts: ['drawer'], reason: 'The command picker: on a phone its search field and its list run edge to edge in a drawer that follows the keyboard.' },
  'src/components/kit/ResponsiveDialog.tsx': { lifts: ['dialog', 'drawer'], reason: 'The seam.' },
  'src/components/command-palette/CommandPalette.tsx': { lifts: ['dialog'], reason: 'Find opens over every page with its own keyboard handling.' },
  'src/components/command-palette/CommandPaletteContent.tsx': { lifts: ['dialog'], reason: 'Find opens over every page with its own keyboard handling.' },
  'src/components/command-palette/CommandPaletteContent.test.tsx': { lifts: ['dialog'], reason: 'The test of Find.' },
  'src/components/settings/RestartOverlay.tsx': { lifts: ['dialog'], reason: 'The restart progress covers the app until the server is back, and the user cannot close it.' },
  'src/components/themes/CustomThemeEditor.tsx': { lifts: ['dialog', 'drawer'], reason: 'The theme editor stays open without a modal beside the page that it previews, and its CSS field fills the sheet.' },
  'src/components/konami/RabbitRunDialog.tsx': { lifts: ['dialog'], reason: 'The game fills its dialog.' },
}

export const modalMigrationAllowlist = JSON.parse(readFileSync(new URL('./modal-migration-allowlist.json', import.meta.url), 'utf8'))

export function modalLifts(file) {
  if (file in modalPermanentExceptions) return modalPermanentExceptions[file].lifts
  if (file in modalMigrationAllowlist) return ['dialog']
  return []
}

export const modalExemptFiles = [...Object.keys(modalPermanentExceptions), ...Object.keys(modalMigrationAllowlist)]

function exemptionGroups() {
  const groups = new Map()
  for (const file of modalExemptFiles) {
    const key = modalLifts(file).join('+')
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  return [...groups].map(([key, files]) => {
    const names = key.split('+')
    return {
      key,
      files,
      imports: new Set(names.flatMap(name => lifts[name].imports)),
      syntax: new Set(names.flatMap(name => lifts[name].syntax)),
    }
  })
}

function exemptions(block, groups) {
  const imports = block.rules?.['no-restricted-imports']
  const syntax = block.rules?.['no-restricted-syntax']
  const files = block.files ?? ['**/*']
  return groups.flatMap(group => {
    const rules = {}
    if (imports?.[1].patterns.some(pattern => group.imports.has(pattern))) {
      const [severity, { patterns, ...rest }] = imports
      rules['no-restricted-imports'] = [severity, { ...rest, patterns: patterns.filter(pattern => !group.imports.has(pattern)) }]
    }
    if (syntax?.some(entry => group.syntax.has(entry))) {
      rules['no-restricted-syntax'] = syntax.filter(entry => !group.syntax.has(entry))
    }
    if (Object.keys(rules).length === 0) return []
    return [{
      name: `modal-guard/${group.key}`,
      files: group.files.flatMap(file => files.map(pattern => [pattern, file])),
      ...(block.ignores ? { ignores: block.ignores } : {}),
      rules,
    }]
  })
}

export function withModalGuard(blocks) {
  const groups = exemptionGroups()
  return blocks.flatMap(block => [block, ...exemptions(block, groups)])
}
