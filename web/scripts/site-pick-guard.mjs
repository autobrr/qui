const gazelleSiteMessage = 'The backend owns the RED/OPS site table. Read the sites from useSitePickSources in @/lib/site-pick or the gazellePlan of a search.'
const sitePickMessage = 'The Site pick module in @/lib/site-pick owns which sites a search can ask (ADR 0098). Read the Torznab indexers and the RED/OPS sites with useSitePickOptions or useSitePickSources from "@/lib/site-pick", and turn a picked value into a request with sitePickChange or sitePickFromIds.'
export const sitePickRestrictions = ['listTorznabIndexers', 'getCrossSeedGazelleSites'].map(property => ({ object: 'api', property, message: sitePickMessage }))
export const sitePickOwnerFiles = ['src/lib/site-pick.ts', 'src/components/indexers/**', 'src/pages/Search.tsx', '**/*.test.{ts,tsx}', '**/__tests__/**']
const gazelleSiteDomains = '/orpheus\\.network|opsfet\\.ch|flacsfor\\.me|redacted\\.sh/i'
export const gazelleSiteSelectors = [
  { selector: 'Literal[regex.pattern=/orpheus|opsfet|flacsfor|redacted/i]', message: gazelleSiteMessage },
  { selector: `Literal[value=${gazelleSiteDomains}]`, message: gazelleSiteMessage },
  { selector: `TemplateElement[value.raw=${gazelleSiteDomains}]`, message: gazelleSiteMessage },
]
