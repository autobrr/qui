import assert from "node:assert/strict";
import { test } from "node:test";
import { flaggedAccounts } from "../flagged.mjs";

test("flaggedAccounts reads each named account once, in the forms that the agent writes", () => {
  const report = "Outcome: needs-info.\n\nSuspicious account: Bridge-Demo\n- **Suspicious account:** `@other1`\nSuspicious account: bridge-demo";
  assert.deepEqual(flaggedAccounts(report), ["bridge-demo", "other1"]);
});

test("flaggedAccounts takes nothing but a login on its own line", () => {
  for (const report of [undefined, "", "No Suspicious account: here", "Suspicious account: none found", "Suspicious account: a,b", "Suspicious account: $(id)", `Suspicious account: ${"a".repeat(40)}`]) {
    assert.deepEqual(flaggedAccounts(report), [], String(report));
  }
});

test("flaggedAccounts stops at three accounts", () => {
  assert.equal(flaggedAccounts(["a", "b", "c", "d"].map((l) => `Suspicious account: ${l}`).join("\n")).length, 3);
});
