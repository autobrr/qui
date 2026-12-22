/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useState } from "react"

import { useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { parseDeleteLaterTerms, valuesFromScheduledDelete, type DeleteLaterValues } from "@/lib/scheduled-delete"
import type { ScheduledDeleteRow } from "@/types"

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

export function useDeleteLater(open: boolean, sharedSchedule?: ScheduledDeleteRow) {
  const [saved, setSaved] = useClientSetting(DELETE_LATER_VALUES_KEY, VALUES_SETTING)
  const settingsSettled = useClientSettingsSettled()
  const initialValues = () => (sharedSchedule ? valuesFromScheduledDelete(sharedSchedule) : saved)
  const [later, setLater] = useState(() => open && sharedSchedule !== undefined)
  const [hasSharedSchedule, setHasSharedSchedule] = useState(() => sharedSchedule !== undefined)
  const [values, setValues] = useState(initialValues)
  const [savedDeleteFiles, setSavedDeleteFiles] = useState<boolean>(() => sharedSchedule?.delete_files ?? false)
  const [savedBlockCrossSeeds, setSavedBlockCrossSeeds] = useState<boolean>(() => Boolean(sharedSchedule?.block_cross_seeds))
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setLater(sharedSchedule !== undefined)
      setHasSharedSchedule(sharedSchedule !== undefined)
      setValues(initialValues())
      if (sharedSchedule) {
        setSavedDeleteFiles(sharedSchedule.delete_files)
        setSavedBlockCrossSeeds(Boolean(sharedSchedule.block_cross_seeds))
      }
    }
  }
  return {
    later,
    settled: settingsSettled || sharedSchedule !== undefined,
    hasSharedSchedule,
    setLater: (checked: boolean) => {
      setLater(checked)
      if (checked) {
        setValues(initialValues())
        setHasSharedSchedule(sharedSchedule !== undefined)
        if (sharedSchedule) {
          setSavedDeleteFiles(sharedSchedule.delete_files)
          setSavedBlockCrossSeeds(Boolean(sharedSchedule.block_cross_seeds))
        }
      }
    },
    values,
    setValues,
    deleteFiles: savedDeleteFiles,
    setDeleteFiles: setSavedDeleteFiles,
    blockCrossSeeds: savedBlockCrossSeeds,
    setBlockCrossSeeds: setSavedBlockCrossSeeds,
    terms: parseDeleteLaterTerms(values),
    remember: () => setSaved(values),
  }
}

export type DeleteLaterState = ReturnType<typeof useDeleteLater>
