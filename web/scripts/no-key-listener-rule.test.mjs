import assert from "node:assert/strict"
import path from "node:path"
import { ESLint, RuleTester } from "eslint"
import { describe, it } from "node:test"

import config from "../eslint.config.js"
import { noKeyListener } from "./no-key-listener-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

const listener = [{ messageId: "listener" }]
const library = [{ messageId: "library" }]

tester.run("no-key-listener", noKeyListener, {
  valid: [
    "window.addEventListener(\"resize\", onResize)",
    "document.addEventListener(\"visibilitychange\", onChange)",
    "window.removeEventListener(\"keydown\", onKeyDown)",
    "document.removeEventListener(\"keyup\", onKeyUp)",
    "const view = <input onKeyDown={handleKeyDown} onKeyUp={handleKeyUp} onKeyPress={handleKeyPress} />",
    "const props = { onKeyDown: handleKeyDown }",
    "const current = window.onkeydown",
    "let onkeydown = null; onkeydown = handleKeyDown",
    "import { useState } from \"react\"",
    "import { attachShortcutListener } from \"@/lib/shortcuts/listener\"",
    "import { helper } from \"./tinykeys-helper\"",
  ],
  invalid: [
    { code: "window.addEventListener(\"keydown\", onKeyDown)", errors: listener },
    { code: "document.addEventListener(\"keyup\", onKeyUp)", errors: listener },
    { code: "element.addEventListener(\"keypress\", onKeyPress)", errors: listener },
    { code: "element?.addEventListener(\"keydown\", onKeyDown)", errors: listener },
    { code: "element.addEventListener?.(\"keydown\", onKeyDown)", errors: listener },
    { code: "window[\"addEventListener\"](\"keydown\", onKeyDown)", errors: listener },
    { code: "window[`addEventListener`](`keyup`, onKeyUp)", errors: listener },
    { code: "addEventListener(\"keydown\", onKeyDown)", errors: listener },
    { code: "window.onkeydown = onKeyDown", errors: listener },
    { code: "document.onkeyup = onKeyUp", errors: listener },
    { code: "element.onkeypress = onKeyPress", errors: listener },
    { code: "window[\"onkeydown\"] = onKeyDown", errors: listener },
    { code: "window[`onkeyup`] ??= onKeyUp", errors: listener },
    { code: "onkeydown = onKeyDown", errors: listener },
    { code: "import { useHotkeys } from \"react-hotkeys-hook\"", errors: library },
    { code: "import hotkeys from \"hotkeys-js\"", errors: library },
    { code: "import Mousetrap from \"mousetrap\"", errors: library },
    { code: "import { tinykeys } from \"tinykeys\"", errors: library },
    { code: "import \"mousetrap/plugins/global-bind\"", errors: library },
    { code: "export { useHotkeys } from \"react-hotkeys-hook\"", errors: library },
    { code: "export * from \"tinykeys\"", errors: library },
    { code: "const mod = import(\"hotkeys-js\")", errors: library },
    { code: "const mousetrap = require(\"mousetrap\")", errors: library },
  ],
})

const webRoot = path.resolve(import.meta.dirname, "..")

function lintWithoutTypeInfo() {
  const fastConfig = config.filter((block) => !block.languageOptions?.parserOptions?.projectService)
  return new ESLint({
    cwd: webRoot,
    overrideConfigFile: true,
    overrideConfig: fastConfig,
  })
}

async function ruleMessages(eslint, code, filePath) {
  const [result] = await eslint.lintText(code, { filePath: path.join(webRoot, filePath) })
  return result.messages.filter((message) => message.ruleId === "qui/no-key-listener")
}

describe("no-key-listener config scope", () => {
  it("reports listeners in app source and skips listener.ts, tests, and control props", async () => {
    const eslint = lintWithoutTypeInfo()

    for (const filePath of ["src/components/NewPanel.tsx", "src/lib/shortcuts/commands.ts"]) {
      const messages = await ruleMessages(
        eslint,
        "window.addEventListener(\"keydown\", () => {})\n",
        filePath
      )
      assert.equal(messages.length, 1, `expected 1 report in ${filePath}`)
      assert.match(messages[0].message, /src\/lib\/shortcuts\/listener\.ts/)
      assert.match(messages[0].message, /Command/)
    }

    for (const filePath of [
      "src/lib/shortcuts/listener.ts",
      "src/components/NewPanel.test.tsx",
      "src/components/__tests__/NewPanel.ts",
      "src/test/helper.ts",
    ]) {
      const messages = await ruleMessages(
        eslint,
        "window.addEventListener(\"keydown\", () => {})\n",
        filePath
      )
      assert.equal(messages.length, 0, `expected no report in ${filePath}`)
    }

    const propMessages = await ruleMessages(
      eslint,
      "export function Box() { return <input type=\"text\" onKeyDown={() => {}} /> }\n",
      "src/components/NewPanel.tsx"
    )
    assert.equal(propMessages.length, 0)
  })
})
