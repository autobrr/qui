import { RuleTester } from "eslint"
import { describe, it } from "node:test"

import { noRawTable } from "./no-raw-table-rule.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
})

const rawTable = [{ messageId: "rawTable" }]
const stickyHeader = [{ messageId: "stickyHeader" }]

tester.run("no-raw-table", noRawTable, {
  valid: [
    "<Table stickyHeader containerClassName=\"max-h-[60vh]\"><TableHeader className=\"bg-muted\" /></Table>",
    "<Table><TableHeader className={cn(selectable ? undefined : \"hidden\")} /></Table>",
    "<div className=\"sticky top-0\" />",
  ],
  invalid: [
    { code: "<table className=\"w-full\" />", errors: rawTable },
    { code: "<thead className=\"sticky top-0\" />", errors: rawTable },
    { code: "<TableHeader className=\"sticky top-0 z-10 bg-background\" />", errors: stickyHeader },
    { code: "<TableHeader className={`sticky ${extra}`} />", errors: stickyHeader },
    { code: "<TableHeader className={cn(\"bg-muted\", pinned && \"sticky top-0\")} />", errors: stickyHeader },
  ],
})
