/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"
import { PagePending } from "./components/layout/PagePending"
import { RouteError } from "./components/layout/RouteError"
import { ProblemReportHost } from "./components/problem-reports/LazyProblemReportDialogRoot"
import { getBaseUrl } from "./lib/base-url"
import { recordRouteError } from "./lib/browser-errors"
import { queryClient } from "./lib/query-client"
import { showPendingOnFirstLoadOnly } from "./lib/route-pending"

const basepath = getBaseUrl().slice(0, -1) || undefined

export const router = createRouter({
  routeTree,
  basepath,
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  defaultErrorComponent: RouteError,
  defaultOnCatch: recordRouteError,
  InnerWrap: ProblemReportHost,
  defaultPendingComponent: PagePending,
  context: { queryClient },
})

showPendingOnFirstLoadOnly(router, "/_authenticated")

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
