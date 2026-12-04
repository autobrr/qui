/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Check, ChevronsUpDown } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  ResponsiveCommand,
  ResponsiveCommandEmpty,
  ResponsiveCommandGroup,
  ResponsiveCommandInput,
  ResponsiveCommandItem,
  ResponsiveCommandList,
  ResponsiveCommandPopover
} from "@/components/ui/responsive-command-popover"
import { cn } from "@/lib/utils"

interface TimezonePickerProps {
  id?: string
  value: string
  groups: readonly (readonly [string, readonly string[]])[]
  disabled?: boolean
  onChange: (timezone: string) => void
}

const label = (timezone: string) => timezone.replace(/_/g, " ")

export function TimezonePicker({ id, value, groups, disabled, onChange }: TimezonePickerProps) {
  const { t } = useTranslation("settings")
  const [open, setOpen] = useState(false)

  return (
    <ResponsiveCommandPopover
      open={open}
      onOpenChange={setOpen}
      title={t("dateTime.timezone")}
      popoverWidth="var(--radix-popover-trigger-width)"
      trigger={
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="w-full justify-between">
          <span className="truncate">{label(value)}</span>
          <ChevronsUpDown className="opacity-50" aria-hidden />
        </Button>
      }
    >
      <ResponsiveCommand defaultValue={value}>
        <ResponsiveCommandInput placeholder={t("dateTime.searchTimezones")} aria-label={t("dateTime.searchTimezones")} />
        <ResponsiveCommandList>
          <ResponsiveCommandEmpty>{t("dateTime.noTimezone")}</ResponsiveCommandEmpty>
          {groups.map(([heading, timezones]) => (
            <ResponsiveCommandGroup key={heading} heading={heading}>
              {timezones.map((timezone) => (
                <ResponsiveCommandItem
                  key={timezone}
                  value={timezone}
                  keywords={[label(timezone)]}
                  onSelect={() => {
                    onChange(timezone)
                    setOpen(false)
                  }}
                >
                  <Check className={cn("mr-2 size-4", timezone === value ? "opacity-100" : "opacity-0")} aria-hidden />
                  {label(timezone)}
                </ResponsiveCommandItem>
              ))}
            </ResponsiveCommandGroup>
          ))}
        </ResponsiveCommandList>
      </ResponsiveCommand>
    </ResponsiveCommandPopover>
  )
}
