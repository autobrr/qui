---
status: accepted
date: 2026-12-05
---

# Every modal goes through the responsive dialog seam, picking quick drawer or form sheet by content

Modals in qui drifted between centered dialogs, swipeable drawers, and non-swipeable bottom sheets on phones, checked three viewport widths (640 px, 768 px, and 1024 px), and broke under the iOS Safari keyboard. Every modal now goes through `ResponsiveDialog` or `ConfirmDialog` in `web/src/components/kit`, and the caller states what the panel holds (`kind="quick"` or `kind="form"`) instead of picking a primitive.

On a phone (`< 640 px`, or a phone turned sideways), `quick` is a swipeable bottom drawer and `form` is a tall sheet that does not swipe, with its top fixed and its height set to the visual viewport. From 640 px up, including an iPad mini upright (744 px) and a desktop, both are dialogs: `form` sits at `7.5dvh` from the top, `quick` in the center, and `role="alertdialog"` gives alert-dialog semantics, so a click outside does not close it. Pickers are popovers there.

One store in `web/src/hooks/useVisualViewport.ts` reads the visual viewport for every open panel. It counts its subscribers, attaches its listeners for the first one, reads the screen fresh at that moment, and detaches after the last one. A resize of more than 60 px (the single jump of an iOS keyboard) glides in 250 ms, a smaller step (the per-frame steps of an Android keyboard) or a turn of the phone follows at once. When focus leaves the fields of an iOS keyboard for something that is not a field, the store guesses that the keyboard closes and starts the glide down, and it reads the real height again after 450 ms.

`no-restricted-imports` and `no-restricted-syntax` ban the raw dialog, alert dialog, drawer, `vaul`, `CommandDialog`, and a bottom `SheetContent` in every file. `withModalGuard` in `web/scripts/modal-guard.mjs` puts a twin after each block of `web/eslint.config.js` that sets those rules, so a later block cannot bring the ban back for a listed file or drop it for another. A side sheet (`side="left"` or `side="right"`) stays allowed outside Settings.

## Consequences

- Phone users get one gesture model: a drawer that swipes down for an action, a picker, a question, or one field, and a sheet that stays put for a form. A quick drawer or a question can open over a form sheet, and nothing goes deeper.
- The keyboard of Safari and Android, the space for the fade band at the top of an iOS Home Screen app, the safe areas, the auto-focus on touch screens, and the phone breakpoint live in one module.
- From 640 px up, an iPad shows dialogs and popovers, not bottom drawers across the full width. The page layouts keep their own widths: the torrent cards below 768 px and the footer nav below 1024 px.
- `modalPermanentExceptions` in `web/scripts/modal-guard.mjs` lists the files that keep a raw primitive, each with its reason and the bans that it lifts (the dialogs, the drawers, or both): the primitives and their tests, the seam, the command picker, Find, the restart overlay, the custom theme editor, and the Konami game.
- `web/scripts/modal-migration-allowlist.json` holds the files that still open a raw dialog or alert dialog until their migration. They may keep those, and the drawer and bottom-sheet bans still apply to them. `go run ./scripts/ratchet` fails when it gains a file that the base branch does not list, and `web/scripts/eslint-config.test.mjs` fails when a listed file no longer imports a raw modal. The list ends empty and goes away.

## Considered options

- **Swipeable drawers for forms too.** Rejected after tests on an iPhone in Safari: a stray swipe can lose typed input, scrolling the body fights the drag, and a picker in the form stacks a second drag handle.
- **Drawers on an iPad mini upright (up to 768 px).** Rejected: a bottom drawer across 744 px looks stretched, iPadOS shows forms as sheets in the middle, and many iPad users type on a hardware keyboard.
- **Hold the unmigrated files in `eslint-suppressions.json`.** Rejected: a suppression of `no-restricted-imports` would also hide every other import ban in those files. A list with reasons that only shrinks keeps the other bans.
- **A sheet or keyboard library (Silk, `react-modal-sheet`, Base UI).** Rejected: WebKit reports no per-frame keyboard height to any library, Silk has a commercial license that GPL-2.0 does not allow, and a small store with a CSS glide handles the iOS jump and the Android steps with no dependency.
