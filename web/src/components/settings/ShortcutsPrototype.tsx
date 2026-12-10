/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo } from "react"

import { useInstances } from "@/hooks/useInstances"

import { useShortcutsPrototypeState } from "./prototype-shortcuts/data"
import { ShortcutDialogs } from "./prototype-shortcuts/parts"
import { PrototypeSwitcher, type PrototypeVariantOption } from "./prototype-shortcuts/PrototypeSwitcher"
import { VariantAssigned } from "./prototype-shortcuts/VariantAssigned"
import { VariantFolded } from "./prototype-shortcuts/VariantFolded"
import { VariantSheet } from "./prototype-shortcuts/VariantSheet"
import { VariantTabs } from "./prototype-shortcuts/VariantTabs"
import { VariantToday } from "./prototype-shortcuts/VariantToday"

type VariantKey = "A" | "B" | "C" | "D" | "Z"

const VARIANTS: readonly PrototypeVariantOption<VariantKey>[] = [
  { key: "A", label: "Folded groups" },
  { key: "B", label: "Cheat sheet" },
  { key: "C", label: "Group tabs" },
  { key: "D", label: "Your keys first" },
  { key: "Z", label: "Today's layout, every command" },
]

interface ShortcutsPrototypeProps {
  readonly variant: string | undefined
  readonly onVariantChange: (variant: string) => void
}

export function ShortcutsPrototype({ variant, onVariantChange }: ShortcutsPrototypeProps) {
  const { instances } = useInstances()
  const instanceNames = useMemo(
    () => (instances ?? []).filter((instance) => instance.isActive).map((instance) => instance.name),
    [instances]
  )
  const state = useShortcutsPrototypeState(instanceNames)
  const current = VARIANTS.find((entry) => entry.key === variant)?.key ?? "A"

  return (
    <>
      {current === "A" && <VariantFolded state={state} />}
      {current === "B" && <VariantSheet state={state} />}
      {current === "C" && <VariantTabs state={state} />}
      {current === "D" && <VariantAssigned state={state} />}
      {current === "Z" && <VariantToday state={state} />}
      <ShortcutDialogs state={state} />
      <PrototypeSwitcher
        variants={VARIANTS}
        current={current}
        onChange={onVariantChange}
        disabledKeyboard={state.recording !== null}
      />
    </>
  )
}
