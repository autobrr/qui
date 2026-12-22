/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Search, X } from "lucide-react"
import type { Ref } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useIsPhone } from "@/hooks/useMediaQuery"

interface ShortcutSearchFieldProps {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly onClear: () => void
  readonly inputRef: Ref<HTMLInputElement>
}

export function ShortcutSearchField({ value, onChange, onClear, inputRef }: ShortcutSearchFieldProps) {
  const { t } = useTranslation("settings")
  const isPhone = useIsPhone()

  return (
    <div className="relative min-w-0 flex-1">
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        type="text"
        aria-label={t("shortcuts.search.label")}
        placeholder={isPhone ? t("common:placeholders.search") : t("shortcuts.search.placeholder")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="pr-9 pl-8"
      />
      {value && (
        <button
          type="button"
          aria-label={t("common:header.clearSearch")}
          onClick={onClear}
          className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:text-foreground pointer-coarse:size-9"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  )
}

export function ShortcutSearchNoMatch({ query, onClear }: { readonly query: string; readonly onClear: () => void }) {
  const { t } = useTranslation("settings")

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-2 py-6 text-sm text-muted-foreground">
      <span>{t("shortcuts.search.noMatch", { query })}</span>
      <Button type="button" variant="outline" size="xs" onClick={onClear}>
        {t("common:header.clearSearch")}
      </Button>
    </p>
  )
}
