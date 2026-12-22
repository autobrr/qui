import { RuleTester } from "eslint"
import { describe, it } from "node:test"

import { fixtureHash } from "./fixture-hash-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
})

const notHex = text => ({ messageId: "notHex", data: { text } })

tester.run("fixture-hash", fixtureHash, {
  valid: [
    "makeTorrent({ hash: \"abcdef0123456789abcdef0123456789abcdef01\" })",
    "makeTorrent({ infohash_v2: \"ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789\" })",
    "makeTorrent({ hash: \"a\".repeat(40) })",
    "const rows = items.map((_, index) => makeTorrent({ hash: index.toString(16).padStart(40, \"0\") }))",
    "makeTorrent({ hash: `${prefix}${index}` })",
    "makeTorrent({ hash: \"\" })",
    "const hashes = [\"a\", \"b\", \"c\"].map(digit => digit.repeat(40))",
    "const notHex = \"zz\"; makeTorrent({ hash: notHex })",
    "const key = { keyHash: \"abc\", passwordHash: \"def\" }",
    "const noHash = \"cannot test HASH\"",
    "function Row({ hash = \"h1\" }) { return hash }",
    "const location = { pathname: \"/settings\", hash: \"themes\" }",
    "navigate({ to: \"/settings\", hash: \"#themes\" })",
  ],
  invalid: [
    {
      code: "const torrents = [makeTorrent({ hash: \"hash-aaa\", name: \"Alpha Release\" })]",
      errors: [notHex("hash-aaa")],
    },
    {
      code: "const rows = Array.from({ length: 250 }, (_, index) => makeTorrent({ hash: `hash-${index}` }))",
      errors: [notHex("hash-${…}")],
    },
    {
      code: "const actionTarget = { kind: \"ticks\", hashes: [\"aaaa\", \"bbbb\", \"cccc\"], count: 3 }",
      errors: [notHex("aaaa"), notHex("bbbb"), notHex("cccc")],
    },
    {
      code: "const hash = \"9f8e7d6c5b4a3210\"",
      errors: [notHex("9f8e7d6c5b4a3210")],
    },
    {
      code: "const body = { \"infohash_v1\": \"v1\", infohashV2: `v2` }",
      errors: [notHex("v1"), notHex("v2")],
    },
    {
      code: "const request = { targetHashes: [\"e01\"], sourceHash: \"abcdef0123456789abcdef0123456789abcdef0\" }",
      errors: [notHex("e01"), notHex("abcdef0123456789abcdef0123456789abcdef0")],
    },
  ],
})
