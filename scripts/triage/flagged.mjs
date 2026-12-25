// flaggedAccounts reads the `Suspicious account: <login>` lines of the final
// triage report. The flag-accounts job of triage.yml tags a maintainer for each.
export function flaggedAccounts(report) {
  const lines = (report ?? "").matchAll(/^[\s*_>-]*Suspicious account:[\s*_`@]*([a-z\d](?:-?[a-z\d]){0,38})[\s*_`.]*$/gim);
  return [...new Set([...lines].map((m) => m[1].toLowerCase()))].slice(0, 3);
}
