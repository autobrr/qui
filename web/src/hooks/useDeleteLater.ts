/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"

import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { parseDeleteLaterTerms, type DeleteLaterValues } from "@/lib/scheduled-delete"

export const DELETE_LATER_VALUES_KEY = "qui-delete-later-terms"

const FIRST_VALUES: DeleteLaterValues = { days: "7", ratio: "1.0" }

function parseValues(raw: string): DeleteLaterValues {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed === "object" && parsed !== null && "days" in parsed && "ratio" in parsed && typeof parsed.days === "string" && typeof parsed.ratio === "string") {
    return { days: parsed.days, ratio: parsed.ratio }
  }
  throw new Error("not Delete later values")
}

const VALUES_SETTING = { defaultValue: FIRST_VALUES, parse: parseValues }

export function useDeleteLater(open: boolean) {
  const [saved, setSaved] = useClientSetting(DELETE_LATER_VALUES_KEY, VALUES_SETTING)
  const settled = useClientSettingsSettled()
  const [later, setLater] = useState(false)
  const [values, setValues] = useState(saved)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setLater(false)
  }
  return {
    later,
    settled,
    setLater: (checked: boolean) => {
      setLater(checked)
      if (checked) setValues(saved)
    },
    values,
    setValues,
    terms: parseDeleteLaterTerms(values),
    remember: () => setSaved(values),
  }
}

export type DeleteLaterState = ReturnType<typeof useDeleteLater>
