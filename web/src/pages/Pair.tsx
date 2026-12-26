/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { SwitchRow } from "@/components/kit/SwitchRow"
import { ServerUnreachable } from "@/components/layout/ServerUnreachable"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Logo } from "@/components/ui/Logo"
import { useAuth } from "@/hooks/useAuth"
import { api, SessionExpiredError } from "@/lib/api"
import { clearPairingRequest, parsePairingRequest, returnToApp, storePairingRequest, type PairingRequest } from "@/lib/pairing"
import { useMutation } from "@tanstack/react-query"
import { getRouteApi, Navigate, useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { useTranslation } from "react-i18next"

const route = getRouteApi("/pair")

function ApprovalForm({ request }: { request: PairingRequest }) {
  const { t } = useTranslation("auth")
  const [manageTorrents, setManageTorrents] = useState(false)
  const approval = useMutation({
    onMutate: () => storePairingRequest(request),
    mutationFn: () => api.approvePairing(request.code_challenge, manageTorrents),
    onSuccess: ({ code }) => returnToApp(request.state, { code }),
    onError: (error) => {
      if (!(error instanceof SessionExpiredError)) clearPairingRequest()
    },
  })

  if (approval.isSuccess) {
    return <p role="status" className="text-center text-sm text-muted-foreground">{t("pair.approved")}</p>
  }

  return (
    <div className="space-y-6">
      <p className="text-sm">{t("pair.viewAccess")}</p>
      <SwitchRow
        label={t("pair.manageLabel")}
        description={t("pair.manageDescription")}
        checked={manageTorrents}
        onCheckedChange={setManageTorrents}
        disabled={approval.isPending}
      />
      {approval.isError && (
        <Alert variant="destructive">
          <AlertDescription>{t("pair.failed")}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-2">
        <Button className="w-full" size="lg" onClick={() => approval.mutate()} pending={approval.isPending}>
          {t("pair.connect")}
        </Button>
        <CancelButton state={request.state} disabled={approval.isPending} />
      </div>
    </div>
  )
}

function CancelButton({ state, disabled = false }: { state: string; disabled?: boolean }) {
  const { t } = useTranslation("auth")
  return (
    <Button
      variant="outline"
      className="w-full"
      size="lg"
      disabled={disabled}
      onClick={() => returnToApp(state, { error: "access_denied" })}
    >
      {t("pair.cancel")}
    </Button>
  )
}

export function Pair() {
  const { t } = useTranslation("auth")
  const request = parsePairingRequest(route.useSearch())
  const { user, isAuthenticated, isLoading, serverUnreachable, isCheckingAuth } = useAuth()
  const router = useRouter()

  if (request && serverUnreachable) {
    return <ServerUnreachable retrying={isCheckingAuth} onRetry={() => void router.invalidate()} />
  }
  if (request && isLoading) return null
  if (request && !isAuthenticated) return <Navigate to="/login" replace />

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-6 sm:px-6">
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader className="text-center">
          <Logo className="mx-auto mb-2 h-12 w-12" />
          <CardTitle>{t("pair.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          {!request && <p role="alert" className="text-center text-sm text-muted-foreground">{t("pair.invalidLink")}</p>}
          {request && user?.auth_method === "none" && (
            <div className="space-y-6">
              <p className="text-center text-sm text-muted-foreground">{t("pair.signInOff")}</p>
              <CancelButton state={request.state} />
            </div>
          )}
          {request && user?.auth_method !== "none" && <ApprovalForm request={request} />}
        </CardContent>
      </Card>
    </div>
  )
}
