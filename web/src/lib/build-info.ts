/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const FALLBACK_VERSION = "0.0.0-dev"

export function withV(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version
}

export function getAppVersion(): string {
  if (typeof window === "undefined") {
    return FALLBACK_VERSION
  }

  const version = window.__QUI_VERSION__
  if (!version || version.trim() === "") {
    return FALLBACK_VERSION
  }

  return version
}

function isNightlyVersion(version: string): boolean {
  return /^v?\d+\.\d+\.\d+-nightly(\.|$)/.test(version.trim())
}

export function getVersionLabel(): string {
  const version = getAppVersion()
  const commit = typeof window === "undefined" ? undefined : window.__QUI_COMMIT__?.trim()
  return isNightlyVersion(version) && commit ? `${version} (${commit.slice(0, 7)})` : version
}
