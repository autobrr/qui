import { RuleTester } from "eslint"
import { describe, it } from "node:test"

import { noPartialMediaQueryMock } from "./no-partial-media-query-mock-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
})

const partialMock = [{ messageId: "partialMock" }]

tester.run("no-partial-media-query-mock", noPartialMediaQueryMock, {
  valid: [
    "vi.mock(\"@/hooks/useMediaQuery\", async (importOriginal) => ({ ...(await importOriginal()), useIsMobile: () => true }))",
    "vi.mock(\"@/hooks/useMediaQuery\", async function (importOriginal) { return { ...(await importOriginal()), useIsPhone: () => false } })",
    "vi.mock(\"../hooks/useMediaQuery\", async orig => ({ ...(await orig()), useMediaQuery: () => false }))",
    "vi.mock(\"@/lib/api\", () => ({ api: {} }))",
  ],
  invalid: [
    {
      code: "vi.mock(\"@/hooks/useMediaQuery\", () => ({ useIsMobile: () => false }))",
      errors: partialMock,
    },
    {
      code: "vi.mock(\"../hooks/useMediaQuery\", () => ({ useMediaQuery: () => false }))",
      errors: partialMock,
    },
    {
      code: "vi.doMock(\"@/hooks/useMediaQuery\", () => ({ useIsPhone: () => true }))",
      errors: partialMock,
    },
    {
      code: "vi.mock(\"@/hooks/useMediaQuery\", (importOriginal) => ({ useIsMobile: () => false }))",
      errors: partialMock,
    },
    {
      code: "vi.mock(\"@/hooks/useMediaQuery\")",
      errors: partialMock,
    },
  ],
})
