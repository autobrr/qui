/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useClientSetting } from "@/lib/client-settings"

const INCOGNITO_STORAGE_KEY = "qui-incognito-mode"

const parseIncognito = (raw: string): boolean => raw === "true"

export function useIncognitoMode(): [boolean, (value: boolean) => void] {
  return useClientSetting<boolean>(INCOGNITO_STORAGE_KEY, {
    defaultValue: false,
    parse: parseIncognito,
    serialize: String,
  })
}
