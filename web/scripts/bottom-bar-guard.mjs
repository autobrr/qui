const bottomBarMessage = 'Rows that the user picks end with SelectionBar from @/components/kit/SelectionBar, which stays at the bottom of the screen: docs/standards/frontend-review.md, "Selection". A bar at the bottom of the screen for another job goes in bottomBarAllowlist in web/scripts/bottom-bar-guard.mjs, with the reason as its value.'
const bottomBarPosition = '/(^|\\s)(sticky|fixed)(\\s|$)/'
const bottomBarEdge = '/(^|\\s)([\\w-]+:)*bottom-/'
export const bottomBarSelectors = [
  { selector: `Literal[value=${bottomBarPosition}][value=${bottomBarEdge}]`, message: bottomBarMessage },
  { selector: `TemplateElement[value.raw=${bottomBarPosition}][value.raw=${bottomBarEdge}]`, message: bottomBarMessage },
]

export const bottomBarAllowlist = {
  'src/components/kit/SelectionBar.tsx': 'The bar for the rows that the user picks.',
  'src/components/layout/PhoneDock.tsx': 'The dock at the bottom of a phone screen: the nav, and the toolbar of the torrent list above it.',
  'src/components/layout/PageVersionBar.tsx': 'On a phone, the notice of a newer qui floats above the nav.',
  'src/components/torrents/TorrentCardsMobile.tsx': 'The torrent list on a phone has its own selection mode, over a list that loads its rows while the user scrolls.',
  'src/components/support/SupportDialog.tsx': 'On a phone, the checkout button of the support dialog stays in view.',
  'src/components/dashboard/DashboardLayoutDock.tsx': 'The floating dock for Dashboard layout editing.',
}
