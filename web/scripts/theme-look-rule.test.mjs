import { RuleTester } from "eslint"
import { describe, it } from "node:test"

import { themeLook } from "./theme-look-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester()

const onlyLook = [{ messageId: "onlyLook" }]
const darkClass = [{ messageId: "darkClass" }]

tester.run("theme-look", themeLook, {
  valid: [
    "const colors = themeLook(theme, dark).cssVars",
    "const theme = { id: \"lamp\", cssVars: { light: {}, dark: {}, onlyLook: \"dark\" } }",
    "const palettes = { light, dark, ...(onlyLook && { onlyLook }) }",
    "const dark = document.documentElement.classList.contains(\"dark\")",
    "row.classList.add(\"selected\")",
    "root.classList.toggle(\"theme-transition\", true)",
  ],
  invalid: [
    { code: "const dark = theme.cssVars.onlyLook === \"dark\" || mode === \"dark\"", errors: onlyLook },
    { code: "const colors = theme.cssVars[theme.cssVars[\"onlyLook\"] ?? \"light\"]", errors: onlyLook },
    { code: "const { onlyLook } = theme.cssVars", errors: onlyLook },
    { code: "const { cssVars: { onlyLook: only } } = theme", errors: onlyLook },
    { code: "document.documentElement.classList.add(\"dark\")", errors: darkClass },
    { code: "root.classList.remove(\"dark\")", errors: darkClass },
    { code: "root.classList.toggle(\"dark\", theme.id === \"lamp\")", errors: darkClass },
    { code: "root[\"classList\"].add(\"theme-transition\", \"dark\")", errors: darkClass },
  ],
})
