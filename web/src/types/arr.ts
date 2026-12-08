/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type ArrInstanceType = "sonarr" | "radarr"

export type ArrTestStatus = "unknown" | "ok" | "error"

export interface ArrInstance {
  id: number
  type: ArrInstanceType
  name: string
  base_url: string
  basic_username?: string
  enabled: boolean
  priority: number
  timeout_seconds: number
  last_test_at?: string
  last_test_status: ArrTestStatus
  last_test_error?: string
  created_at: string
  updated_at: string
}

export interface ArrInstanceFormData {
  type: ArrInstanceType
  name: string
  base_url: string
  api_key: string
  basic_username?: string
  basic_password?: string
  enabled?: boolean
  priority?: number
  timeout_seconds?: number
}

export interface ArrInstanceUpdateData {
  name?: string
  base_url?: string
  api_key?: string
  basic_username?: string
  basic_password?: string
  enabled?: boolean
  priority?: number
  timeout_seconds?: number
}

export interface ArrTestConnectionRequest {
  type: ArrInstanceType
  base_url: string
  api_key: string
  basic_username?: string
  basic_password?: string
}

export interface ArrTestResponse {
  success: boolean
  error?: string
}
