const pageShellMessage = 'A page renders Page from @/components/layout/Page, which owns the padding, the sticky top-bar header, the title, the description, the controls, and any sticky toolbar. A page with sections renders SectionedPage, which renders Page.'

export const pageHeaderInternalImportPattern = {
  regex: '(^|/)layout/(page-header-slot|PageHeaderSlotProvider|IncognitoToggle)(\\.tsx?)?$',
  message: 'The page shell in @/components/layout/Page and @/components/layout/Header owns the sticky header slot and the incognito toggle. Render Page or SectionedPage instead.',
}

export const pageShellSelectors = [
  { selector: 'Program:not(:has(ImportDeclaration[source.value=/^@.components.layout.(Page|SectionedPage)$/]))', message: pageShellMessage },
  { selector: 'Program:not(:has(JSXOpeningElement[name.name=/^(Page|SectionedPage)$/]))', message: pageShellMessage },
  { selector: 'JSXElement[openingElement.name.name=/^[a-z]/] JSXOpeningElement[name.name=/^(Page|SectionedPage)$/]', message: 'Render Page as the root of the page, with no HTML element around it.' },
]

export const pageHeaderOwnerFiles = ['src/components/layout/**', 'src/layouts/AppLayout.tsx']

export const headerBrandImportPattern = {
  regex: '(^|/)(ui/(Logo|AnimatedLogo|NapsterLogo|SwizzinLogo)|hooks/usePersistedSidebarState)(\\.tsx?)?$',
  message: 'HeaderBrand in @/components/layout/HeaderBrand decides when the top bar shows the logo and the Show sidebar button. Render HeaderBrand, and pass it the DockedSidebar that AppLayout builds.',
}

export const headerBrandGuardedFiles = ['src/components/layout/Header.tsx', 'src/components/layout/HeaderInstanceTitle.tsx']
