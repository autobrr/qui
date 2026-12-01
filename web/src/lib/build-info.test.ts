/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, expect, it } from "vitest"

import { getVersionLabel } from "./build-info"

afterEach(() => {
  delete window.__QUI_VERSION__
  delete window.__QUI_COMMIT__
})

it("shows a nightly build with its short commit", () => {
  window.__QUI_VERSION__ = "1.38.0-nightly.20261201"
  window.__QUI_COMMIT__ = "4f1c2ab9e0d3c7b5a1f2e3d4c5b6a7f8e9d0c1b2"

  expect(getVersionLabel()).toBe("1.38.0-nightly.20261201 (4f1c2ab)")
})

it("shows a stable build with its version alone", () => {
  window.__QUI_VERSION__ = "1.37.2"
  window.__QUI_COMMIT__ = "4f1c2ab9e0d3c7b5a1f2e3d4c5b6a7f8e9d0c1b2"

  expect(getVersionLabel()).toBe("1.37.2")
})

it("shows a nightly build without a commit as its version", () => {
  window.__QUI_VERSION__ = "v1.38.0-nightly.20261201.2"

  expect(getVersionLabel()).toBe("v1.38.0-nightly.20261201.2")
})
