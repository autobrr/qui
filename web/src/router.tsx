/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"
import { RouteError } from "./components/layout/RouteError"
import { getBaseUrl } from "./lib/base-url"
import { queryClient } from "./lib/query-client"

const basepath = getBaseUrl().slice(0, -1) || undefined

export const router = createRouter({
  routeTree,
  basepath,
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  defaultErrorComponent: RouteError,
  context: { queryClient },
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}