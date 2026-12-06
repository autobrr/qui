/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it } from "vitest"

import i18n from "@/i18n"
import type { InstanceResponse } from "@/types"
import { PasswordIssuesBanner } from "./PasswordIssuesBanner"

beforeEach(() => {
  i18n.removeResourceBundle("en", "instances")
})
afterEach(cleanup)

function instance(hasDecryptionError: boolean): InstanceResponse {
  return { id: 1, name: "Stub", host: "http://stub", username: "", basicUsername: "", tlsSkipVerify: false, sortOrder: 0, isActive: true, connected: true, hasDecryptionError } as InstanceResponse
}

it.each([
  { name: "an instance that cannot decrypt its password", instances: [instance(false), instance(true)], title: "Password issues detected" },
  { name: "no instance with a password issue", instances: [instance(false)], title: undefined },
])("shows its text in the first render, before the texts of the instances load, for $name", ({ instances, title }) => {
  render(<PasswordIssuesBanner instances={instances} settingsLink={false} />)

  expect(screen.queryByRole("alert")?.textContent).toBe(title && `${title}Some instances cannot decrypt their saved passwords, likely after a configuration change. Re-enter the password of each affected instance.`)
})
