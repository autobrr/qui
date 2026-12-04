/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { Instance, InstanceFormData } from "@/types"

import { instanceAuthTypeOf, instanceFormDefaults, instanceSubmitData, REDACTED } from "./instance-form-data"

const base = { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", username: "", tlsSkipVerify: false } as Instance

const data = (overrides: Partial<InstanceFormData> = {}): InstanceFormData => ({ ...instanceFormDefaults(), name: "seedbox", ...overrides })

describe("instanceAuthTypeOf", () => {
  it.each([
    ["an instance with an API key", { ...base, hasApiKey: true }, "apiKey"],
    ["an instance with neither", base, "none"],
  ])("%s", (_name, instance, want) => {
    expect(instanceAuthTypeOf(instance)).toBe(want)
  })
})

describe("instanceSubmitData", () => {
  it("keeps the stored basic password when its field still holds the placeholder", () => {
    expect(instanceSubmitData(data({ basicUsername: "proxy", basicPassword: REDACTED }), "none", true)).not.toHaveProperty("basicPassword")
  })

  it("keeps the stored API key and clears the login for API key auth", () => {
    const submitted = instanceSubmitData(data({ username: "admin", password: "pw", apiKey: REDACTED }), "apiKey", false)
    expect(submitted).not.toHaveProperty("apiKey")
    expect(submitted).toMatchObject({ username: "", password: "" })
  })
})
