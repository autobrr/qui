const listFilterMessage = 'A list that shows one value of one field (a status, an outcome, or a kind) or All filters with ListFilter from @/components/kit/ListFilter and useListFilter from @/components/kit/use-list-filter: read src/components/kit/AGENTS.md. A toggle that does not filter a list goes in listFilterAllowlist in web/scripts/list-filter-guard.mjs, with the reason as its value. A new entry needs a maintainer, as a lint exception does (ADR 0079).'

export const listFilterSelectors = [
  { selector: 'JSXAttribute[name.name="aria-pressed"]', message: listFilterMessage },
  { selector: 'JSXAttribute[name.name="role"][value.value="radiogroup"]', message: listFilterMessage },
  { selector: 'JSXAttribute[name.name="role"][value.expression.value="radiogroup"]', message: listFilterMessage },
]

export const listFilterAllowlist = {
  'src/components/display-profiles/DisplayProfileIconPicker.tsx': 'The icon picker sets the icon of a display profile.',
  'src/components/indexers/AutodiscoveryDialog.tsx': 'The pressed connection is the one that the dialog imports from.',
  'src/components/instances/marks/InstanceMarkEditor.tsx': 'The mark editor picks the color and the icon of an instance mark.',
  'src/components/layout/IncognitoToggle.tsx': 'The pressed eye turns incognito mode on and off.',
  'src/components/layout/MobileAppearanceDialog.tsx': 'The theme mode and the view mode of the phone nav are settings.',
  'src/components/settings/ApiKeysManager.tsx': 'The pressed template sets the permissions of a new API key.',
  'src/components/settings/TrackerCustomizationsManager.tsx': 'Skip or overwrite sets how an import treats each tracker customization.',
  'src/components/themes/CurrentTheme.tsx': 'The color buttons pick the variation of the theme in use.',
  'src/components/themes/QuickThemeRow.tsx': 'The color buttons pick the variation of the theme in use.',
  'src/components/themes/ThemeTile.tsx': 'A theme tile picks the theme in use.',
  'src/components/torrents/DeleteFilesPreference.tsx': 'The lock remembers the delete-files choice.',
  'src/components/torrents/ManualCrossSeedDialog.tsx': 'The pressed torrent is the target of the manual cross-seed.',
  'src/components/torrents/TorrentFileTree.tsx': 'The pressed button sorts the file tree.',
  'src/components/torrents/details/TorrentFileTable.tsx': 'The pressed column header sorts the file table.',
  'src/components/torrents/mobile-actions/MobileActionGroupList.tsx': 'The pressed pin keeps an action in the phone action tray.',
  'src/components/torrents/table/GroupCopiesToolbar.tsx': 'Group copies turns the grouping of the torrent list on and off.',
  'src/components/torrents/table/StatusBarOverflowPopover.tsx': 'The overflow popover toggles alternative speed limits and picks the desktop view mode.',
  'src/components/torrents/table/TorrentTableStatusBar.tsx': 'The status bar buttons toggle alternative speed limits and incognito mode.',
}

export function listFilterExemptions(bases) {
  const files = Object.keys(listFilterAllowlist)
  const baseOf = file => bases.find(base => base.match(file))
  return bases.map(base => ({
    files: files.filter(file => baseOf(file) === base),
    rules: { 'no-restricted-syntax': ['error', ...base.selectors.filter(selector => !listFilterSelectors.includes(selector))] },
  })).filter(block => block.files.length > 0)
}
