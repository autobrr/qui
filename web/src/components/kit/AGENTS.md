# AGENTS.md

The kit holds the parts that every tab of Settings builds on.

Pick the module by the job:

- A card with a title, a description, header buttons, and the loading and error state of its queries: `Section`. On `submit`, `dirty` holds Save back until a change and marks unsaved changes, and `pendingLabel` names the running step.
- A loading state in the shape of the content that lands: `ListPlaceholder`, `FormPlaceholder`, `FactsPlaceholder`, `TablePlaceholder`, `ChartPlaceholder` from `Placeholder`. A `Section` picks its shape with `loadingShape`.
- An on/off setting: `SwitchRow`, with `pending` (not `disabled`) while a switch that flipped at once saves. A labeled control with help and an error: `Field`.
- Read-only values with labels, with copy buttons: `Facts`. It lays the rows out itself: when a `mono` value with no space in it does not fit beside its label, every row of the list puts the value under the label, and the buttons of a row (`action`) move under the value when they do not fit beside it. `copyShown` keeps the copy button of a row visible without a hover.
- The items of one kind, with a switch, a state, and steps per row: `ResourceList`. A step with `confirm` closes its question at once and dims its row until `onSelect` settles; the caller's mutation toasts a failure. `ResourceRow.pending` dims a busy row. Its empty tile alone: `EmptyTile`, with `action` for a second step such as Clear filters. The ids of the rows that a mutation still runs for: `usePendingIds`.
- The row switch that flips at once and rolls back on a failure: `useRowToggle`, whose `enabled(row)` is the `ResourceRow.enabled` of the row.
- A toast with an Undo button: `toastWithUndo`.
- A form to add or edit an item, also an item to read or one that saves each change at once: `Editor`. `pendingLabel` names the running step on Submit, for example a connection test.
- A question before a step: `ConfirmDialog`. It waits for a promise from `onConfirm`; `closeAtOnce` closes it at once for a step with a predictable outcome.
- Every other modal: `ResponsiveDialog`, with `kind` for what it holds. A phone is the screen that `useIsPhone` matches: a narrow screen, or a phone turned sideways. `kind="quick"` (an action, a picker, a question, one field) is a drawer that swipes down on a phone and a centered dialog on any other screen. `kind="form"` (several fields) is a sheet that stays put on a phone and a dialog near the top on any other screen. `size` (`sm`, `default`, `wide`, `xl`) sets the dialog width. In a dialog, `role="alertdialog"` keeps it open on a click outside; a phone drawer closes on a tap outside while it is dismissible. A form always has a close button; a quick panel has one without a footer, or with `closeButton` when its footer holds links or steps but no Cancel. `dismissible={false}` locks every way to close it while a step runs. `bodyScroll="none"` lets a body with tabs or panes scroll its own parts. Pass the title, description, body, and footer as content: the module owns the padding, the safe areas, the keyboard, and the focus on open (ADR 0117). Put the buttons of a footer in `DialogActions`: they share the width on a phone and sit at the right on any other screen, under an optional `note`.
- A menu panel whose pick opens the next panel, such as More actions on the torrent cards: `useHandoff`. `handOff(open)` closes the menu, and `onCloseAutoFocus` on the menu opens the next panel once the menu has left the screen, so one backdrop shows at a time.
- A drawer that only a phone shows, inside a picker that is a popover on any other screen: `BottomSheet`.
- A list that shows one value of one field (a status, an outcome, or a kind) or All: `ListFilter`, with the pick from `useListFilter`. The pick follows the user to other browsers. Pass the search and buttons of the list as children: they share the row of the bar in a wide card, and move under it in a narrow one. A dialog that opens on All each time takes its pick from `useLocalListFilter`, which saves nothing. `allCount` sets the count of All when the values overlap or leave rows out. `phoneDropdown` shows the dropdown on every phone, with its button and options 44 px high.
- A few views of one thing that the user switches between, for example the setup of each client: `OptionTabs`. It shows tabs, and a dropdown when the tabs do not fit their row. `ListFilter` builds on it.
- The actions for the rows that the user picked, at the end of a table or a list: `SelectionBar`. Other pages use it too. Its placement is in "Selection" in `docs/standards/frontend-review.md`.
- A page with sections, for example Settings: `SectionedPage` in `@/components/layout`.

On `Field` and `SwitchRow`, `help` puts the text in a tooltip beside the label, and `description` shows it under the control. Fixed help goes in `help`. `description` is for the text that "Field help" in `docs/standards/frontend-review.md` keeps inline, and for text that changes with the setting.

When a module cannot do what a tab needs, extend the module, and add a test of the new prop beside the module, as `ResourceList.test.tsx` does. A local copy beside the tab splits the look of Settings. A file that must keep its own card or sheet, for example because the torrent list opens it too, goes in `settingsKitAllowlist` in `web/eslint.config.js`.

Every change here reaches every tab. After a change, open each tab that uses the module at 390 px and at 1280 px, and after a change to `ResponsiveDialog` also at 744 px.
