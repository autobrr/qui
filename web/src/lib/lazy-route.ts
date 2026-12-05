/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ensureNamespaces } from "@/i18n"
import { lazyRouteComponent } from "@tanstack/react-router"

export function lazyPage<T extends Record<string, unknown>, K extends keyof T & string>(
  load: () => Promise<T>,
  exportName: K,
  namespaces?: readonly string[]
) {
  return lazyRouteComponent(async () => {
    const [, mod] = await Promise.all([
      namespaces ? ensureNamespaces(namespaces) : Promise.resolve(),
      load(),
    ])
    return mod
  }, exportName)
}
