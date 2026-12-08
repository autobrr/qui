import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import { ESLint } from "eslint"

import config from "../eslint.config.js"
import { bottomBarAllowlist, bottomBarSelectors } from "./bottom-bar-guard.mjs"
import { listFilterAllowlist, listFilterSelectors } from "./list-filter-guard.mjs"
import { headerBrandGuardedFiles, pageHeaderInternalImportPattern, pageHeaderOwnerFiles } from "./page-shell-guard.mjs"
import { bottomSheetSelector, modalExemptFiles, modalImportPatterns, modalLifts, modalMigrationAllowlist, modalPermanentExceptions } from "./modal-guard.mjs"

const webRoot = path.resolve(import.meta.dirname, "..")

function importPatternKey(pattern) {
  const names = pattern.importNames ? `:${[...pattern.importNames].sort().join(",")}` : ""
  return `${pattern.regex}${names}`
}

function propertyKey(entry) {
  return `${entry.object}.${entry.property}`
}

function baseBlock(ruleName) {
  return config.find(
    block =>
      Array.isArray(block.files) &&
      block.files.length === 1 &&
      block.files[0] === "**/*.{ts,tsx}" &&
      block.rules?.[ruleName]
  )
}

function lintWithoutTypeInfo() {
  const fastConfig = config.filter(block => !block.languageOptions?.parserOptions?.projectService)
  return new ESLint({
    cwd: webRoot,
    overrideConfigFile: true,
    overrideConfig: fastConfig,
  })
}

async function ruleIds(eslint, code, filePath) {
  const [result] = await eslint.lintText(code, { filePath: path.join(webRoot, filePath) })
  return result.messages.map(message => message.ruleId)
}

describe("eslint.config.js override inheritance", () => {
  it("keeps every shared no-restricted-imports pattern unless explicitly exempted", () => {
    const base = baseBlock("no-restricted-imports")
    assert.ok(base, "expected base no-restricted-imports block")
    const baseKeys = base.rules["no-restricted-imports"][1].patterns.map(importPatternKey)

    const pageHeaderFiles = new Set([...pageHeaderOwnerFiles, ...headerBrandGuardedFiles])
    const modalKeys = modalImportPatterns.map(importPatternKey)
    const pageHeaderKey = importPatternKey(pageHeaderInternalImportPattern)
    const blocks = config.filter(block => !block.name?.startsWith("modal-guard/"))

    const allowedForBlock = (block) => {
      const files = block.files ?? []
      if (files.length === 0) return undefined
      if (files.every(file => pageHeaderFiles.has(file))) return [pageHeaderKey]
      if (files.includes("src/pages/Settings.tsx")) return []

      const key = JSON.stringify(files)
      const byFiles = new Map([
        [
          JSON.stringify([
            "src/hooks/useTorrentListController.ts",
            "src/hooks/useTorrentListController.test.tsx",
            "src/hooks/useTorrentsList.test.tsx",
          ]),
          [
            "(^|/)useTorrentsList$",
            "(^|/)torrent-table/(useBulkActionWrappers|useCrossSeedOrchestration|useFilterLifecycle)$",
            "(^|/)copy-groups$:countTickedCopies,summarizeCopyGroups",
          ],
        ],
        [
          JSON.stringify([
            "src/components/torrents/bulk-actions/**",
            "src/components/torrents/{TorrentDialogs,TorrentDialogs.panel,DeleteTorrentDialog}.test.tsx",
          ]),
          [
            "(^|/)(TorrentDialogs|DeleteTorrentDialog)$:CreateAndAssignCategoryDialog,DeleteTorrentDialog,LocationWarningDialog,RenameTorrentDialog,SetCategoryDialog,SetCommentDialog,SetLocationDialog,ShareLimitDialog,SpeedLimitsDialog,TagEditorDialog,TmmConfirmDialog",
          ],
        ],
        [
          JSON.stringify(["src/hooks/useCopyGroupRows.ts"]),
          ["(^|/)copy-groups$:countTickedCopies,summarizeCopyGroups"],
        ],
        [
          JSON.stringify(["src/components/ui/{dialog,alert-dialog,sheet}.tsx"]),
          ["^@radix-ui/react-(alert-)?dialog$"],
        ],
        [
          JSON.stringify(["src/components/ui/sonner.tsx"]),
          ["^sonner$:Toaster,useSonner"],
        ],
        [
          JSON.stringify(["src/lib/incognito/**"]),
          ["(^|/)incognito/fake-values$"],
        ],
        [
          JSON.stringify(["src/components/run-history/**"]),
          ["(^|/)run-history/(RunRow|RunDialog)$", "(^|/)run-history/queries$:runResultsQuery"],
        ],
      ])
      return byFiles.get(key)
    }

    let overrideCount = 0
    for (const block of blocks) {
      if (block === base || !block.rules?.["no-restricted-imports"]) continue
      overrideCount += 1
      for (let index = config.indexOf(block) + 1; config[index]?.name?.startsWith("modal-guard/"); index += 1) {
        const twin = config[index]
        if (!twin.rules["no-restricted-imports"]) continue
        const twinPatterns = new Set(twin.rules["no-restricted-imports"][1].patterns.map(importPatternKey))
        const twinDropped = block.rules["no-restricted-imports"][1].patterns.map(importPatternKey).filter(pattern => !twinPatterns.has(pattern))
        assert.ok(twinDropped.length > 0 && twinDropped.every(key => modalKeys.includes(key)), `${twin.name} after ${JSON.stringify(block.files)} must drop only modal patterns, dropped ${JSON.stringify(twinDropped)}`)
      }
      const patterns = new Set(block.rules["no-restricted-imports"][1].patterns.map(importPatternKey))
      const dropped = baseKeys.filter(pattern => !patterns.has(pattern)).sort()
      const allowed = allowedForBlock(block)
      assert.ok(
        allowed !== undefined,
        `unexpected no-restricted-imports override for ${JSON.stringify(block.files)}`
      )
      assert.deepEqual(
        dropped,
        [...allowed].sort(),
        `override ${JSON.stringify(block.files)} dropped unexpected no-restricted-imports patterns`
      )
    }
    assert.ok(overrideCount > 0, "expected at least one no-restricted-imports override")
  })

  it("keeps every shared no-restricted-properties rule unless explicitly exempted", () => {
    const base = baseBlock("no-restricted-properties")
    assert.ok(base, "expected base no-restricted-properties block")
    const baseKeys = base.rules["no-restricted-properties"].slice(1).map(propertyKey)

    const allowedForBlock = (block) => {
      const files = block.files ?? []
      if (files.length === 0) return undefined
      if (files.includes("src/components/torrents/bulk-actions/**")) return ["api.bulkAction"]
      if (files.includes("src/lib/site-pick.ts")) return ["api.getCrossSeedGazelleSites", "api.listTorznabIndexers"]
      if (files.includes("src/hooks/useTabTitle.ts")) return ["document.title"]
      if (files.includes("src/components/run-history/**")) return ["api.listCrossSeedRunResults", "api.listCrossSeedSearchRunResults"]
      return undefined
    }

    let overrideCount = 0
    for (const block of config) {
      if (block === base || !block.rules?.["no-restricted-properties"]) continue
      overrideCount += 1
      const entries = new Set(block.rules["no-restricted-properties"].slice(1).map(propertyKey))
      const dropped = baseKeys.filter(entry => !entries.has(entry)).sort()
      const allowed = allowedForBlock(block)
      assert.ok(
        allowed !== undefined,
        `unexpected no-restricted-properties override for ${JSON.stringify(block.files)}`
      )
      assert.deepEqual(
        dropped,
        [...allowed].sort(),
        `override ${JSON.stringify(block.files)} dropped unexpected no-restricted-properties entries`
      )
    }
    assert.ok(overrideCount > 0, "expected at least one no-restricted-properties override")
  })

  it("keeps every shared no-restricted-syntax selector unless explicitly exempted", () => {
    const base = baseBlock("no-restricted-syntax")
    assert.ok(base, "expected base no-restricted-syntax block")
    const baseSelectors = base.rules["no-restricted-syntax"].slice(1).map(entry => entry.selector)

    const rawText = baseSelectors.filter(selector => selector.includes("passwordManagerAttributes"))
    const bottomBar = bottomBarSelectors.map(entry => entry.selector)
    const listFilter = listFilterSelectors.map(entry => entry.selector)
    const tooltipDelay = baseSelectors.filter(selector => selector.includes("delayDuration"))
    const tooltipProvider = baseSelectors.filter(selector => selector.includes("TooltipProvider"))
    const bottomSheet = [bottomSheetSelector.selector]
    const uiExempt = [...rawText, ...bottomBar, ...listFilter]
    const bottomBarFiles = new Set(Object.keys(bottomBarAllowlist))
    const listFilterFiles = new Set(Object.keys(listFilterAllowlist))

    const allowedForBlock = (block) => {
      const files = block.files ?? []
      if (files.length === 0) return undefined
      if (files.length === 1 && files[0] === "src/components/ui/**") return uiExempt
      if (files.length === 1 && files[0] === "src/components/ui/tooltip.tsx") {
        return [...uiExempt, ...tooltipDelay, ...tooltipProvider]
      }
      if (files.length === 1 && files[0] === "src/App.tsx") return tooltipProvider
      if (files.length === 1 && files[0] === "src/components/layout/Sidebar.tsx") return tooltipDelay
      if (files.length === 1 && files[0] === "src/components/ui/SystemNoticeList.tsx") {
        return [...uiExempt, ...tooltipDelay]
      }
      if (files.length === 1 && files[0] === "src/pages/*.tsx") return []
      if (files.every(file => listFilterFiles.has(file))) {
        return files.every(file => bottomBarFiles.has(file)) ? [...bottomBar, ...listFilter] : listFilter
      }
      if (files.every(file => bottomBarFiles.has(file))) return bottomBar
      return undefined
    }

    let overrideCount = 0
    for (const block of config) {
      if (block === base || !block.rules?.["no-restricted-syntax"]) continue
      if (block.name?.startsWith("modal-guard/")) {
        let parentIndex = config.indexOf(block) - 1
        while (config[parentIndex].name?.startsWith("modal-guard/")) parentIndex -= 1
        const before = config[parentIndex]
        const kept = new Set(block.rules["no-restricted-syntax"].slice(1).map(entry => entry.selector))
        const dropped = before.rules["no-restricted-syntax"].slice(1).map(entry => entry.selector).filter(selector => !kept.has(selector))
        assert.deepEqual(dropped, bottomSheet, `the modal exemption after ${JSON.stringify(before.files)} must drop only the bottom sheet selector`)
        continue
      }
      overrideCount += 1
      const selectors = new Set(block.rules["no-restricted-syntax"].slice(1).map(entry => entry.selector))
      const dropped = baseSelectors.filter(selector => !selectors.has(selector)).sort()
      const allowed = allowedForBlock(block)
      assert.ok(
        allowed !== undefined,
        `unexpected no-restricted-syntax override for ${JSON.stringify(block.files)}`
      )
      assert.deepEqual(
        dropped,
        [...allowed].sort(),
        `override ${JSON.stringify(block.files)} dropped unexpected no-restricted-syntax selectors`
      )
    }
    assert.ok(overrideCount > 0, "expected at least one no-restricted-syntax override")
  })

  it("enforces shared import bans through overrides on both aliased and relative paths", async () => {
    const eslint = lintWithoutTypeInfo()

    for (const specifier of [
      "@/components/layout/IncognitoToggle",
      "../components/layout/IncognitoToggle",
      "vaul",
      "@/hooks/useTorrentsList",
    ]) {
      const ids = await ruleIds(
        eslint,
        `import { x } from "${specifier}"\nexport const y = x\n`,
        "src/pages/Settings.tsx"
      )
      assert.ok(
        ids.includes("no-restricted-imports"),
        `expected src/pages/Settings.tsx to reject ${specifier}, got ${JSON.stringify(ids)}`
      )
    }

    for (const filePath of [
      "src/hooks/useCopyGroupRows.ts",
      "src/hooks/useTorrentListController.ts",
      "src/components/ui/sonner.tsx",
      "src/lib/incognito/index.ts",
    ]) {
      const ids = await ruleIds(
        eslint,
        "import { Drawer } from \"vaul\"\nexport const x = Drawer\n",
        filePath
      )
      assert.ok(
        ids.includes("no-restricted-imports"),
        `expected ${filePath} to reject vaul, got ${JSON.stringify(ids)}`
      )
    }

    const headerLogo = await ruleIds(
      eslint,
      "import { Logo } from \"@/components/ui/Logo\"\nexport const x = Logo\n",
      "src/components/layout/Header.tsx"
    )
    assert.ok(headerLogo.includes("no-restricted-imports"))

    const headerOwn = await ruleIds(
      eslint,
      "import { IncognitoToggle } from \"./IncognitoToggle\"\nexport const x = IncognitoToggle\n",
      "src/components/layout/Header.tsx"
    )
    assert.ok(!headerOwn.includes("no-restricted-imports"))
  })

  it("enforces shared syntax bans through syntax overrides", async () => {
    const eslint = lintWithoutTypeInfo()

    for (const filePath of ["src/App.tsx", "src/components/layout/Sidebar.tsx"]) {
      const ids = await ruleIds(
        eslint,
        "export function Demo() { return <input type=\"text\" aria-pressed=\"true\" /> }\n",
        filePath
      )
      const syntaxHits = ids.filter(id => id === "no-restricted-syntax")
      assert.equal(syntaxHits.length, 2, `expected 2 syntax errors in ${filePath}, got ${JSON.stringify(ids)}`)
    }
  })
})

describe("modal guard", () => {
  const modalKeys = modalImportPatterns.map(importPatternKey)
  const representativeFiles = [
    "src/components/torrents/NewPanel.tsx",
    "src/hooks/useTorrentListController.ts",
    "src/components/torrents/bulk-actions/NewAction.tsx",
    "src/hooks/useCopyGroupRows.ts",
    "src/components/ui/sonner.tsx",
    "src/components/ui/NewPart.tsx",
    "src/components/ui/tooltip.tsx",
    "src/components/ui/SystemNoticeList.tsx",
    "src/lib/incognito/index.ts",
    "src/components/settings/NewTab.tsx",
    "src/components/themes/NewThemePart.tsx",
    "src/components/layout/NewBar.tsx",
    "src/components/layout/HeaderInstanceTitle.tsx",
    "src/layouts/AppLayout.tsx",
    "src/pages/NewPage.tsx",
    "src/App.tsx",
    "src/components/layout/Sidebar.tsx",
    ...Object.keys(bottomBarAllowlist),
    ...Object.keys(listFilterAllowlist),
  ].filter(file => !modalExemptFiles.includes(file))

  async function effective(file) {
    const resolved = await lintWithoutTypeInfo().calculateConfigForFile(path.join(webRoot, file))
    const imports = resolved.rules["no-restricted-imports"]?.[1]?.patterns?.map(importPatternKey) ?? []
    const syntax = (resolved.rules["no-restricted-syntax"] ?? []).slice(1).map(entry => entry.selector)
    return { imports, syntax }
  }

  it("bans every raw modal import in a file of every override block", async () => {
    for (const file of representativeFiles) {
      const { imports } = await effective(file)
      for (const key of modalKeys) assert.ok(imports.includes(key), `${file} must ban ${key}`)
    }
  })

  it("bans a bottom sheet in a file of every override block", async () => {
    for (const file of representativeFiles) {
      const { syntax } = await effective(file)
      assert.ok(syntax.includes(bottomSheetSelector.selector), `${file} must ban a bottom SheetContent`)
    }
  })

  it("lifts only the bans that a listed file needs, and keeps the other bans of its blocks", async () => {
    const dialogKeys = modalKeys.filter(key => /dialog|command/.test(key))
    const drawerKeys = modalKeys.filter(key => !dialogKeys.includes(key))
    for (const file of modalExemptFiles) {
      const lifted = modalLifts(file)
      const { imports, syntax } = await effective(file)
      for (const key of dialogKeys) assert.equal(!imports.includes(key), lifted.includes("dialog"), `${file}: ${key}`)
      for (const key of drawerKeys) assert.equal(!imports.includes(key), lifted.includes("drawer"), `${file}: ${key}`)
      if (!file.endsWith(".test.tsx")) assert.equal(!syntax.includes(bottomSheetSelector.selector), lifted.includes("drawer"), `${file}: a bottom SheetContent`)
      assert.ok(imports.includes("^@radix-ui/react-(alert-)?dialog$") || file.startsWith("src/components/ui/"), `${file} keeps the Radix dialog ban`)
    }
    const header = await effective("src/components/layout/Header.tsx")
    assert.ok(header.imports.some(key => key.includes("usePersistedSidebarState")), "Header.tsx keeps the header brand ban")
  })

  it("reports raw modals in code and leaves side panels alone", async () => {
    const eslint = lintWithoutTypeInfo()
    const banned = [
      ["import { Dialog } from \"@/components/ui/dialog\"\nexport const x = Dialog\n", "src/components/torrents/NewPanel.tsx"],
      ["import { AlertDialog } from \"../ui/alert-dialog\"\nexport const x = AlertDialog\n", "src/components/settings/NewTab.tsx"],
      ["import { Drawer } from \"vaul\"\nexport const x = Drawer\n", "src/components/torrents/bulk-actions/NewAction.tsx"],
      ["import { CommandDialog } from \"@/components/ui/command\"\nexport const x = CommandDialog\n", "src/pages/NewPage.tsx"],
      ["import { Dialog } from \"@/components/ui/dialog\"\nexport const x = Dialog\n", "src/components/layout/NewBar.tsx"],
    ]
    for (const [code, file] of banned) {
      const ids = await ruleIds(eslint, code, file)
      assert.ok(ids.includes("no-restricted-imports"), `expected ${file} to reject a raw modal, got ${JSON.stringify(ids)}`)
    }

    const command = await ruleIds(eslint, "import { Command } from \"@/components/ui/command\"\nexport const x = Command\n", "src/components/torrents/NewPanel.tsx")
    assert.ok(!command.includes("no-restricted-imports"))

    const migrationFile = Object.keys(modalMigrationAllowlist)[0]
    assert.ok(migrationFile, "expected at least one remaining file on the migration allowlist")

    const drawerInMigration = await ruleIds(eslint, "import { Drawer } from \"vaul\"\nexport const x = Drawer\n", migrationFile)
    assert.ok(drawerInMigration.includes("no-restricted-imports"), "a file on the migration allowlist may keep its dialog, not add a drawer")

    const sheet = (side) => `import { Sheet, SheetContent } from "@/components/ui/sheet"\nexport function Panel() { return <Sheet><SheetContent side="${side}" /></Sheet> }\n`
    assert.ok(!(await ruleIds(eslint, sheet("left"), "src/components/torrents/NewPanel.tsx")).includes("no-restricted-syntax"))
    assert.ok(!(await ruleIds(eslint, sheet("right"), "src/components/torrents/NewPanel.tsx")).includes("no-restricted-syntax"))
    assert.ok((await ruleIds(eslint, sheet("bottom"), "src/components/torrents/NewPanel.tsx")).includes("no-restricted-syntax"))

    const allowed = await ruleIds(eslint, "import { Dialog } from \"@/components/ui/dialog\"\nexport const x = Dialog\n", migrationFile)
    assert.ok(!allowed.includes("no-restricted-imports"), `${migrationFile} is on the migration allowlist, got ${JSON.stringify(allowed)}`)
  })

  it("lists each file once, and only files that still import a raw modal", () => {
    const permanent = Object.keys(modalPermanentExceptions)
    for (const file of Object.keys(modalMigrationAllowlist)) {
      assert.ok(!permanent.includes(file), `${file} is on both lists`)
      const source = readFileSync(path.join(webRoot, file), "utf8")
      const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map(match => match[1])
      const raw = imports.some(specifier => modalImportPatterns.some(pattern => !pattern.importNames && new RegExp(pattern.regex).test(specifier)))
      assert.ok(raw, `${file} no longer imports a raw dialog, alert dialog, or drawer. Delete it from scripts/modal-migration-allowlist.json.`)
      assert.ok(modalMigrationAllowlist[file].trim().length > 0, `${file} needs a reason`)
    }
  })
})
