import { lookup } from "node:dns/promises"
import { expect, test } from "vitest"

test("reaches out on purpose", async () => {
  await expect(lookup("registry.npmjs.org")).rejects.toThrow()
})
