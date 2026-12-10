# Prototype: Settings › Keyboard shortcuts at full size

Throwaway code for the design question of the epic autobrr/qui#5178: what should the page look like when it holds all 53 commands and the 13 fixed keys?

Four variants and a baseline, on the real route `/settings?tab=keyboard-shortcuts`, picked with `&variant=A` to `D` or `Z` and with the bar at the bottom of the page (dev build only). The left and right arrow keys step through them. Without `variant` the route shows the real page.

| Key | Variant | File |
| --- | --- | --- |
| A | Folded groups | `VariantFolded.tsx` |
| B | Cheat sheet | `VariantSheet.tsx` |
| C | Group tabs | `VariantTabs.tsx` |
| D | Your keys first | `VariantAssigned.tsx` |
| Z | Today's layout with every command | `VariantToday.tsx` |

## The pick

The maintainer picked **A, Folded groups** (`VariantFolded.tsx`, with the rows of `parts.tsx`). The comment on autobrr/qui#5178 describes it. These answers go with it:

- A key of the Instances group belongs to the position in the sidebar. The row shows the name of the instance at that position, with "Instance 1" beside it.
- A position without an instance shows only while it holds a key. Unified shows only with two or more active instances.
- The dot of a changed row is a button, and it opens the menu with **Reset to default**. The row has no second menu button.
- Torrent actions has six sub-groups in the order of the right-click menu, and the search matches their names.
- Every group is folded on each visit. The page saves no open group.
- The line of a key that is not active ends in the link **Move it here**. A click on the key itself records a replacement, as on every other key.

## Files

`../ShortcutsPrototype.tsx` mounts the variants: the Settings page may import only a file at the root of `components/settings`. `commands.ts` holds the command list, the groups, and the sample keys. `data.ts` holds the search and the state, which lives in memory and saves nothing. `parts.tsx` holds the search field, the key, the recorder hint, and the two questions. `PrototypeRecorder.tsx` is a cut-down copy of the real recorder.

Run it with `pnpm dev` in `web/` against a qui server.

ESLint and the hardcoded text check leave out this folder and `../ShortcutsPrototype.tsx` on this branch (`web/eslint.config.js`, `web/scripts/find-hardcoded-i18n-literals.mjs`). The branch does not merge.
