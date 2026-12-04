/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Footer } from "@/components/Footer"
import { FormPlaceholder } from "@/components/kit/Placeholder"
import { BlurFade } from "@/components/magicui/blur-fade"
import { ShineBorder } from "@/components/magicui/shine-border"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/ui/Logo"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { navigateAfterAuth } from "@/lib/add-intent"
import { api } from "@/lib/api"
import { themeArea } from "@/lib/theme-areas"
import { useQuery } from "@tanstack/react-query"
import { useForm } from "@tanstack/react-form"
import { useNavigate } from "@tanstack/react-router"
import { Fingerprint, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { useTranslation } from "react-i18next"

export function Login() {
  const { t } = useTranslation("auth")
  const navigate = useNavigate()
  const { login, isLoggingIn, loginError, setIsAuthenticated, isAuthenticated, isLoading } = useAuth()

  const [callbackFailed, setCallbackFailed] = useState(false)
  const { data: setupRequired, isPending: setupCheckPending } = useQuery({
    queryKey: ["setup-required"],
    queryFn: () => api.checkSetupRequired(),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  })

  const {
    data: oidcConfig,
    isError: oidcConfigFailed,
    refetch: refetchOIDCConfig,
    isFetching: isFetchingOIDCConfig,
    isPending: oidcConfigPending,
  } = useQuery({
    queryKey: ["oidc-config"],
    queryFn: () => api.getOIDCConfig(),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  })

  useEffect(() => {
    if (sessionStorage.getItem("qui_sso_recovered")) {
      sessionStorage.removeItem("qui_sso_recovered")
      toast.info(t("login.ssoRecovered"))
    }
  }, [t])

  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      navigate({ to: "/dashboard" })
      return
    }

    if (setupRequired) {
      navigate({ to: "/setup" })
      return
    }

    const urlParams = new URLSearchParams(window.location.search)
    const code = urlParams.get("code")
    const state = urlParams.get("state")

    if (code && state) {
      api.validate().then(() => {
        setIsAuthenticated(true)
        navigateAfterAuth(navigate, "/")
      }).catch(error => {
        setCallbackFailed(true)
        toast.error(error.message || t("login.oidcFailed"))
      })
    }
  }, [setupRequired, navigate, setIsAuthenticated, isAuthenticated, isLoading, t])

  const form = useForm({
    defaultValues: {
      username: "",
      password: "",
      rememberMe: true,
    },
    onSubmit: async ({ value }) => {
      login(value)
    },
  })

  const oidcUnavailable = oidcConfig?.providerUnavailable === true || (oidcConfig === undefined && oidcConfigFailed)

  const handleOIDCLogin = async () => {
    let config = oidcConfig
    if (oidcUnavailable) {
      config = (await refetchOIDCConfig()).data
    }
    if (config?.enabled && config.authorizationUrl) {
      window.location.href = config.authorizationUrl
    }
  }

  if (oidcConfig === null) {
    return (
      <div {...themeArea("login")} className="flex h-screen items-center justify-center bg-background">
        <div className="text-center">{t("login.loading")}</div>
      </div>
    )
  }

  const callbackParams = new URLSearchParams(window.location.search)
  const finishingSignIn = Boolean(callbackParams.get("code") && callbackParams.get("state")) && !callbackFailed
  const waiting = finishingSignIn || oidcConfigPending || setupCheckPending || setupRequired === true
  const showBuiltInLogin = !oidcConfig?.enabled || !oidcConfig?.disableBuiltInLogin
  const showOIDC = oidcConfig?.enabled || oidcUnavailable

  return (
    <div {...themeArea("login")} className="flex h-screen items-center justify-center bg-background px-4 sm:px-6">
      <BlurFade duration={0.2} delay={0} blur="10px" className="w-full max-w-md">
        <Card className="relative overflow-hidden w-full shadow-xl">
          <ShineBorder shineColor={["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]} />
          <CardHeader className="text-center">
            <div className="flex items-center justify-center mb-2">
              <Logo className="h-12 w-12" />
            </div>
            <CardTitle className="text-3xl font-bold pointer-events-none select-none">
              {t("login.title")}
            </CardTitle>
            <CardDescription className="pointer-events-none select-none">
              {t("login.subtitle")}
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-6">
            {waiting && (
              <div aria-busy="true" className="space-y-4">
                {finishingSignIn ? (
                  <p role="status" className="flex h-56 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    {t("login.signingIn")}
                  </p>
                ) : (
                  <>
                    <FormPlaceholder fields={2} />
                    <Skeleton className="h-10 w-full" />
                  </>
                )}
              </div>
            )}
            {!waiting && showBuiltInLogin && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  form.handleSubmit()
                }}
                className="space-y-4"
              >
                <form.Field
                  name="username"
                  validators={{
                    onChange: ({ value }) => {
                      if (!value) return t("login.usernameRequired")
                      return undefined
                    },
                  }}
                >
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={field.name}>{t("login.usernameLabel")}</Label>
                      <Input
                        id={field.name}
                        type="text"
                        autoComplete="username"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        placeholder={t("login.usernamePlaceholder")}
                      />
                      {field.state.meta.isTouched && field.state.meta.errors[0] && (
                        <p className="text-sm text-destructive">{field.state.meta.errors[0]}</p>
                      )}
                    </div>
                  )}
                </form.Field>

                <form.Field
                  name="password"
                  validators={{
                    onChange: ({ value }) => {
                      if (!value) return t("login.passwordRequired")
                      return undefined
                    },
                  }}
                >
                  {(field) => (
                    <div className="space-y-2">
                      <Label htmlFor={field.name}>{t("login.passwordLabel")}</Label>
                      <Input
                        id={field.name}
                        type="password"
                        autoComplete="current-password"
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        placeholder={t("login.passwordPlaceholder")}
                      />
                      {field.state.meta.isTouched && field.state.meta.errors[0] && (
                        <p className="text-sm text-destructive">{field.state.meta.errors[0]}</p>
                      )}
                    </div>
                  )}
                </form.Field>

                <form.Field name="rememberMe">
                  {(field) => (
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id={field.name}
                        checked={field.state.value}
                        onCheckedChange={(checked) => field.handleChange(checked === true)}
                      />
                      <Label
                        htmlFor={field.name}
                        className="text-sm font-normal leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                      >
                        {t("login.rememberMe")}
                      </Label>
                    </div>
                  )}
                </form.Field>

                {loginError && (
                  <div className="bg-destructive/10 border border-destructive/20 text-destructive px-4 py-3 rounded-md text-sm">
                    {typeof loginError === "string"? loginError: loginError.message?.includes("Invalid credentials") || loginError.message?.includes("401") || loginError.message?.includes("403") ? t("login.invalidCredentials"): loginError.message || t("login.loginFailed")}
                  </div>
                )}

                <form.Subscribe
                  selector={(state) => [state.canSubmit, state.isSubmitting]}
                >
                  {([canSubmit, isSubmitting]) => (
                    <Button
                      type="submit"
                      className="w-full"
                      size="lg"
                      disabled={!canSubmit || isSubmitting || isLoggingIn}
                    >
                      {isLoggingIn ? t("login.loggingIn") : t("login.signIn")}
                    </Button>
                  )}
                </form.Subscribe>
              </form>
            )}

            {!waiting && showBuiltInLogin && showOIDC && (
              <div className="relative my-6">
                <div className="absolute inset-0 flex items-center">
                  <Separator className="w-full" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-background px-2 text-muted-foreground">
                    {t("login.orContinueWith")}
                  </span>
                </div>
              </div>
            )}

            {!waiting && showOIDC && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                size="lg"
                onClick={handleOIDCLogin}
                disabled={isFetchingOIDCConfig}
              >
                <Fingerprint className="mr-2 h-5 w-5" />
                {t("login.openIdConnect")}
              </Button>
            )}

            {oidcUnavailable && !isFetchingOIDCConfig && (
              <p className="mt-3 text-center text-sm text-muted-foreground">
                {t("login.oidcProviderUnavailable")}
              </p>
            )}

            <Footer />
          </CardContent>
        </Card>
      </BlurFade>
    </div>
  )
}
