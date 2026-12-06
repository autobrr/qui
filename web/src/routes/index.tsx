/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/")({
  staticData: { title: null },
  beforeLoad: () => {
    throw redirect({ to: "/dashboard", replace: true })
  },
})
