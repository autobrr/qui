/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api, APIError } from "@/lib/api"
import type { SSHCredentials, SSHTestResponse } from "@/types"
import { useCallback, useReducer, useRef } from "react"

export type SSHSetupState =
  | { kind: "idle"; result: SSHTestResponse | null; error: string | null }
  | { kind: "saving"; result: SSHTestResponse | null }
  | { kind: "testing"; result: SSHTestResponse | null }
  | { kind: "pinning"; result: SSHTestResponse }

export type SSHSetupAction =
  | { type: "save" }
  | { type: "saved" }
  | { type: "test" }
  | { type: "tested"; result: SSHTestResponse }
  | { type: "pin" }
  | { type: "testFailed"; error: string }
  | { type: "failed"; error: string }
  | { type: "reset" }

export const initialSSHSetupState: SSHSetupState = { kind: "idle", result: null, error: null }

export function sshSetupReducer(state: SSHSetupState, action: SSHSetupAction): SSHSetupState {
  switch (action.type) {
    case "save":
      return { kind: "saving", result: state.result }
    case "saved":
      return { kind: "idle", result: null, error: null }
    case "test":
      return { kind: "testing", result: state.result }
    case "tested":
      return { kind: "idle", result: action.result, error: null }
    case "pin":
      return state.result ? { kind: "pinning", result: state.result } : state
    case "testFailed":
      return { kind: "idle", result: null, error: action.error }
    case "failed":
      return { kind: "idle", result: state.result, error: action.error }
    case "reset":
      return initialSSHSetupState
  }
}

const STALE_PIN_CODES = new Set([
  "ssh_host_key_mismatch",
  "ssh_host_key_already_pinned",
  "ssh_host_key_not_pinned",
  "ssh_endpoint_changed",
])

function isStalePin(error: unknown): boolean {
  return error instanceof APIError && error.code !== undefined && STALE_PIN_CODES.has(error.code)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface UseSSHSetupOptions {
  instanceId: number
  onChanged: () => Promise<unknown> | void
}

export function useSSHSetup({ instanceId, onChanged }: UseSSHSetupOptions) {
  const [state, dispatch] = useReducer(sshSetupReducer, initialSSHSetupState)
  const generation = useRef(0)

  const test = useCallback(async () => {
    const run = generation.current
    dispatch({ type: "test" })
    try {
      const result = await api.testSSH(instanceId)
      await onChanged()
      if (run === generation.current) dispatch({ type: "tested", result })
    } catch (error) {
      if (run === generation.current) dispatch({ type: "testFailed", error: errorText(error) })
    }
  }, [instanceId, onChanged])

  const save = useCallback(async (credentials: SSHCredentials) => {
    dispatch({ type: "save" })
    try {
      await api.setSSHCredentials(instanceId, credentials)
      await onChanged()
      dispatch({ type: "saved" })
      void test()
      return true
    } catch (error) {
      dispatch({ type: "failed", error: errorText(error) })
      return false
    }
  }, [instanceId, onChanged, test])

  const clear = useCallback(async () => {
    dispatch({ type: "save" })
    try {
      await api.clearSSHCredentials(instanceId)
      await onChanged()
      dispatch({ type: "saved" })
      return true
    } catch (error) {
      dispatch({ type: "failed", error: errorText(error) })
      return false
    }
  }, [instanceId, onChanged])

  const pin = useCallback(async (replace: boolean) => {
    const hostKey = state.result?.hostKey
    if (!hostKey) {
      return
    }
    dispatch({ type: "pin" })
    try {
      if (replace) {
        await api.replaceSSHHostKey(instanceId, hostKey)
      } else {
        await api.confirmSSHHostKey(instanceId, hostKey)
      }
    } catch (error) {
      if (!isStalePin(error)) {
        dispatch({ type: "failed", error: errorText(error) })
        return
      }
    }
    await onChanged()
    await test()
  }, [instanceId, onChanged, state.result?.hostKey, test])

  const reset = useCallback(() => {
    generation.current += 1
    dispatch({ type: "reset" })
  }, [])

  return { state, test, save, clear, pin, reset }
}
