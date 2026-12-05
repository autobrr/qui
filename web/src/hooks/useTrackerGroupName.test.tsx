/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { renderHook } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import i18n, { ensureNamespaces } from "@/i18n"
import { useTrackerGroupName } from "./useTrackerGroupName"

afterEach(() => i18n.changeLanguage("en"))

it.each([
  ["Public", "Öffentlich"],
  ["No tracker", "Kein Tracker"],
])("names the group %s in the language of the user with only the common texts loaded", async (group, expected) => {
  await ensureNamespaces(["common"], "de")
  await i18n.changeLanguage("de")

  const { result } = renderHook(() => useTrackerGroupName())

  expect(result.current(group)).toBe(expected)
})
