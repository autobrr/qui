/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazyPage } from "@/lib/lazy-route"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/login")({
  staticData: {
    title: { titleKey: "login.pageTitle", titleNs: "auth" },
  },
  component: lazyPage(() => import("@/pages/Login"), "Login"),
})
