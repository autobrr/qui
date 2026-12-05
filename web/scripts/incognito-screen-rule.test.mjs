import { RuleTester } from "eslint"
import { describe, it } from "node:test"
import path from "node:path"
import tseslint from "typescript-eslint"

import { incognitoScreen } from "./incognito-screen-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const fixture = path.join(import.meta.dirname, "incognito-screen-fixture")

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { projectService: true, tsconfigRootDir: fixture, ecmaFeatures: { jsx: true } },
  },
})

const header = [
  "import type { TorrentName, TrackerAddress } from \"../../src/types/sensitive\"",
  "declare const torrent: { hash: string; name: TorrentName; tracker: TrackerAddress; size: number; instanceName: string }",
  "declare const incognito: { torrentName: (torrent: { hash: string; name: string }) => string; tracker: (tracker: string) => string }",
  "declare const t: (key: string, values?: Record<string, unknown>) => string",
  "declare const tTorrents: (key: string, values?: Record<string, unknown>) => string",
  "declare const toast: ((message: string) => void) & { success: (message: string, options?: { description?: string }) => void }",
  "declare const copy: (text: string) => void",
  "declare const names: TorrentName[]",
  "",
].join("\n")

const filename = path.join(fixture, "screen.tsx")
const valid = (code) => ({ code: header + code, filename })
const invalid = (code, kind = "torrentName") => ({ code: header + code, filename, errors: [{ messageId: "shown", data: { kind, label: kind === "torrentName" ? "torrent name" : kind } }] })

tester.run("incognito-screen", incognitoScreen, {
  valid: [
    valid("const view = <span>{incognito.torrentName(torrent)}</span>"),
    valid("const view = <span title={incognito.tracker(torrent.tracker)}>{`${incognito.torrentName(torrent)} (${torrent.size})`}</span>"),
    valid("const view = <span>{t(\"torrent.added\", { name: incognito.torrentName(torrent) })}</span>"),
    valid("toast.success(t(\"torrent.deleted\", { name: incognito.torrentName(torrent) }))"),
    valid("const view = <span>{tTorrents(\"torrent.added\", { name: incognito.torrentName(torrent) })}</span>"),
    valid("const view = <button onClick={() => copy(torrent.name)}>{t(\"copy\")}</button>"),
    valid("const view = <span>{torrent.instanceName}</span>"),
    valid("const view = <Row key={torrent.name} value={torrent.name} />"),
    valid("const sorted = [torrent.name].sort((a, b) => a.localeCompare(b))"),
    valid("const view = <span>{incognito.torrentName(torrent).slice(0, 20)}</span>"),
    valid("const view = <span>{t(\"torrent.title\").replace(torrent.name, \"\")}</span>"),
    valid("const view = <div>{torrent.name && <span>{incognito.torrentName(torrent)}</span>}</div>"),
  ],
  invalid: [
    invalid("const view = <span>{torrent.name}</span>"),
    invalid("const view = <span>{`${torrent.name} (${torrent.size})`}</span>"),
    invalid("const view = <span>{\"Name: \" + torrent.name}</span>"),
    invalid("const view = <span>{t(\"torrent.added\", { name: torrent.name })}</span>"),
    invalid("toast.success(t(\"torrent.deleted\", { name: torrent.name }))"),
    invalid("const view = <span>{tTorrents(\"torrent.added\", { name: torrent.name })}</span>"),
    invalid("toast(`Deleted ${torrent.name}`)"),
    invalid("toast.success(\"Deleted\", { description: torrent.name })"),
    invalid("const view = <span title={torrent.tracker} />", "tracker"),
    invalid("const view = <span>{torrent.name || \"-\"}</span>"),
    invalid("const view = <ul>{names}</ul>"),
    invalid("const view = <span>{torrent.name.slice(0, 20)}</span>"),
    invalid("const view = <span>{\"Name: %s\".replace(\"%s\", torrent.name)}</span>"),
    invalid("const view = <span>{\"x\".padStart(8, torrent.name)}</span>"),
    invalid("const view = <div>{torrent.size > 0 && torrent.name}</div>"),
  ],
})
