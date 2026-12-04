/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import type { Instance, InstanceFormData } from "@/types"

import { hasAdvancedConnection, instanceAuthTypeOf, instanceFormDefaults, instanceSubmitData, REDACTED } from "./instance-form-data"

const base = { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", username: "", tlsSkipVerify: false } as Instance

const data = (overrides: Partial<InstanceFormData> = {}): InstanceFormData => ({ ...instanceFormDefaults(), name: "seedbox", ...overrides })

describe("instanceAuthTypeOf", () => {
  it.each([
    ["a new instance", undefined, "usernamePassword"],
    ["an instance with an API key", { ...base, hasApiKey: true }, "apiKey"],
    ["an instance with a username", { ...base, username: "admin" }, "usernamePassword"],
    ["an instance with neither", base, "none"],
  ])("%s", (_name, instance, want) => {
    expect(instanceAuthTypeOf(instance)).toBe(want)
  })
})

describe("hasAdvancedConnection", () => {
  it.each([
    ["a new instance", undefined, false],
    ["no rare option", base, false],
    ["basic auth", { ...base, basicUsername: "proxy" }, true],
    ["a skipped TLS check", { ...base, tlsSkipVerify: true }, true],
    ["a public peer address", { ...base, publicPeerAddress: "203.0.113.7:51413" }, true],
  ])("%s", (_name, instance, want) => {
    expect(hasAdvancedConnection(instance)).toBe(want)
  })
})

describe("instanceSubmitData", () => {
  it("clears the basic auth fields when basic auth is off", () => {
    expect(instanceSubmitData(data({ basicUsername: "proxy", basicPassword: "secret" }), "none", false)).toMatchObject({ basicUsername: "", basicPassword: "" })
  })

  it("keeps the stored basic password when its field still holds the placeholder", () => {
    expect(instanceSubmitData(data({ basicUsername: "proxy", basicPassword: REDACTED }), "none", true)).not.toHaveProperty("basicPassword")
  })

  it("keeps the stored password when the password field is empty", () => {
    const submitted = instanceSubmitData(data({ username: "admin", password: "", apiKey: "key" }), "usernamePassword", false)
    expect(submitted).not.toHaveProperty("password")
    expect(submitted).toMatchObject({ username: "admin", apiKey: "" })
  })

  it("keeps the stored API key and clears the login for API key auth", () => {
    const submitted = instanceSubmitData(data({ username: "admin", password: "pw", apiKey: REDACTED }), "apiKey", false)
    expect(submitted).not.toHaveProperty("apiKey")
    expect(submitted).toMatchObject({ username: "", password: "" })
  })

  it("clears every credential for no auth", () => {
    expect(instanceSubmitData(data({ username: "admin", password: "pw", apiKey: "key" }), "none", false)).toMatchObject({ username: "", password: "", apiKey: "" })
  })
})
