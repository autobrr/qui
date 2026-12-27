/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export function isValidCategoryName(name: string): boolean {
  return !name.includes("\\") && name.split("/").every(part => part !== "")
}
