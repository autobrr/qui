# Adding a language

1. Add the code to `supportedLanguages` and its name to `languageNames` in `web/src/i18n/index.ts`, and copy each file of `locales/en/` into `web/src/i18n/locales/<lang>/`.
2. Run `cd web && pnpm check:i18n`. Its tests name each list that still lacks the language.
3. Write the plural categories of the `localeRules` entry by hand, not from CLDR.
4. Add the language to the lists in `README.md` (Features) and `documentation/docs/intro.md` (Features and Languages).
