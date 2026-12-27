/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { authUserQuery, isSignedOutError } from "@/hooks/useAuth"
import { lazyPage } from "@/lib/lazy-route"
import { clearPairingRequest, parsePairingRequest, storePairingRequest } from "@/lib/pairing"
import { pickString } from "@/lib/search-params"
import { createFileRoute, redirect } from "@tanstack/react-router"

interface PairSearch {
  state?: string
  code_challenge?: string
}

export const Route = createFileRoute("/pair")({
  staticData: {
    title: { titleKey: "pair.pageTitle", titleNs: "auth" },
  },
  validateSearch: (search: Record<string, unknown>): PairSearch => ({
    state: pickString(search.state),
    code_challenge: pickString(search.code_challenge),
  }),
  beforeLoad: async ({ context, search }) => {
    const request = parsePairingRequest(search)
    if (!request) return
    storePairingRequest(request)
    try {
      const user = await context.queryClient.ensureQueryData(authUserQuery())
      if (user) {
        clearPairingRequest()
        return
      }
    } catch (error) {
      if (!isSignedOutError(error)) return
    }
    throw redirect({ to: "/login", replace: true })
  },
  component: lazyPage(() => import("@/pages/Pair"), "Pair"),
})
