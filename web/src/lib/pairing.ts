/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { pickString } from "@/lib/search-params"

const STORAGE_KEY = "qui-pairing"
const APP_CALLBACK = "quinative://pair/callback"
const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/

export interface PairingRequest {
  state: string
  code_challenge: string
}

export function parsePairingRequest(search: { state?: unknown; code_challenge?: unknown }): PairingRequest | null {
  const state = pickString(search.state)
  const challenge = pickString(search.code_challenge)
  if (!state || !challenge) return null
  if (!BASE64URL_32_BYTES.test(state) || !BASE64URL_32_BYTES.test(challenge)) return null
  return { state, code_challenge: challenge }
}

export function storePairingRequest({ state, code_challenge }: PairingRequest): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, new URLSearchParams({ state, code_challenge }).toString())
  } catch (err) {
    console.error("[pairing] Failed to store the request:", err)
  }
}

export function readPairingRequest(): PairingRequest | null {
  try {
    return parsePairingRequest(Object.fromEntries(new URLSearchParams(sessionStorage.getItem(STORAGE_KEY) ?? "")))
  } catch (err) {
    console.error("[pairing] Failed to read the request:", err)
    return null
  }
}

export function clearPairingRequest(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch (err) {
    console.error("[pairing] Failed to clear the request:", err)
  }
}

export function returnToApp(state: string, result: { code: string } | { error: "access_denied" }): void {
  clearPairingRequest()
  window.location.assign(`${APP_CALLBACK}?${new URLSearchParams({ ...result, state })}`)
}
