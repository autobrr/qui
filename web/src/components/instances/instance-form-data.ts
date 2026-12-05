/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { DEFAULT_REANNOUNCE_SETTINGS } from "@/lib/instance-validation"
import type { Instance, InstanceFormData } from "@/types"

export const INSTANCE_AUTH_TYPES = ["none", "usernamePassword", "apiKey"] as const

export type InstanceAuthType = typeof INSTANCE_AUTH_TYPES[number]

export const REDACTED = "<redacted>"

export function isInstanceAuthType(value: string): value is InstanceAuthType {
  return INSTANCE_AUTH_TYPES.some(type => type === value)
}

export function instanceAuthTypeOf(instance?: Instance): InstanceAuthType {
  if (!instance) return "usernamePassword"
  return instance.hasApiKey ? "apiKey" : instance.username ? "usernamePassword" : "none"
}

export function instanceFormDefaults(instance?: Instance): InstanceFormData {
  return {
    name: instance?.name ?? "",
    host: instance?.host ?? "http://localhost:8080",
    username: instance?.username ?? "",
    password: "",
    apiKey: instance?.hasApiKey ? REDACTED : "",
    basicUsername: instance?.basicUsername ?? "",
    basicPassword: instance?.basicUsername ? REDACTED : "",
    tlsSkipVerify: instance?.tlsSkipVerify ?? false,
    hasLocalFilesystemAccess: instance?.hasLocalFilesystemAccess ?? false,
    reannounceSettings: instance?.reannounceSettings ?? DEFAULT_REANNOUNCE_SETTINGS,
    publicPeerAddress: instance?.publicPeerAddress ?? "",
  }
}

export function hasAdvancedConnection(instance?: Instance): boolean {
  return !!instance && (!!instance.basicUsername || instance.tlsSkipVerify || !!instance.publicPeerAddress)
}

export function instanceSubmitData(data: InstanceFormData, authType: InstanceAuthType, basicAuth: boolean): InstanceFormData {
  const { basicPassword, ...withoutBasicPassword } = data
  let submitData: InstanceFormData = !basicAuth
    ? { ...data, basicUsername: "", basicPassword: "" }
    : basicPassword === REDACTED ? withoutBasicPassword : data

  if (authType === "none") {
    submitData = { ...submitData, username: "", password: "", apiKey: "" }
  }

  if (authType === "usernamePassword") {
    const { password, ...withoutPassword } = submitData
    submitData = { ...(password === "" ? withoutPassword : submitData), apiKey: "" }
  }

  if (authType === "apiKey") {
    const { apiKey, ...withoutApiKey } = submitData
    submitData = { ...(apiKey === "" || apiKey === REDACTED ? withoutApiKey : submitData), username: "", password: "" }
  }

  return submitData
}
