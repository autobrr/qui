/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { navigateAfterAuth } from "@/lib/add-intent"
import { api } from "@/lib/api"
import { clearBootCache } from "@/lib/boot-cache"
import { clearBootPrefetch, setSignedInHint } from "@/lib/boot-prefetch"
import { authUserQueryKey } from "@/lib/query-client"
import { clearRecentToasts, forgetToasts } from "@/lib/toast-center"
import type { User } from "@/types"
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

const AUTH_CHECK_RETRIES = 3

export function isSignedOutError(error: unknown): boolean {
  return error instanceof Error && "status" in error && (error.status === 401 || error.status === 403 || error.status === 428)
}

export function authUserQuery() {
  return queryOptions<User | null>({
    queryKey: authUserQueryKey,
    queryFn: async () => {
      try {
        const user = await api.checkAuth()
        setSignedInHint(Boolean(user))
        if (!user) clearBootCache()
        return user
      } catch (error) {
        if (isSignedOutError(error)) {
          setSignedInHint(false)
          clearBootCache()
          clearRecentToasts()
        }
        throw error
      }
    },
    retry: (failureCount, error) => !isSignedOutError(error) && failureCount < AUTH_CHECK_RETRIES,
    staleTime: Infinity,
  })
}

export function useAuth() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const { data: user, isLoading, error, isFetching, refetch } = useQuery(authUserQuery())

  const loginMutation = useMutation({
    mutationFn: ({ username, password, rememberMe = false }: { username: string; password: string; rememberMe?: boolean }) =>
      api.login(username, password, rememberMe),
    onSuccess: (data) => {
      clearBootPrefetch()
      setSignedInHint(true)
      queryClient.setQueryData(authUserQueryKey, data.user)
      queryClient.invalidateQueries({ queryKey: ["builtin-themes"] })
      navigateAfterAuth(navigate)
    },
  })

  const setupMutation = useMutation({
    mutationFn: ({ username, password }: { username: string; password: string }) =>
      api.setup(username, password),
    onSuccess: (data) => {
      clearBootPrefetch()
      setSignedInHint(true)
      queryClient.setQueryData(authUserQueryKey, data.user)
      queryClient.setQueryData(["setup-required"], false)
      queryClient.invalidateQueries({ queryKey: ["builtin-themes"] })
      navigateAfterAuth(navigate)
    },
  })

  const logoutMutation = useMutation({
    mutationFn: () => api.logout(),
    onSuccess: () => {
      setSignedInHint(false)
      clearBootCache()
      forgetToasts()
      queryClient.setQueryData(authUserQueryKey, null)
      queryClient.clear()
      navigate({ to: "/login" })
    },
  })

  const setIsAuthenticated = (authenticated: boolean) => {
    if (authenticated) {
      queryClient.invalidateQueries({ queryKey: authUserQueryKey })
    } else {
      setSignedInHint(false)
      clearBootCache()
      clearRecentToasts()
      queryClient.setQueryData(authUserQueryKey, null)
    }
  }

  return {
    user: user ?? undefined,
    isAuthenticated: !!user,
    isLoading,
    error,
    serverUnreachable: error !== null && !user && !isSignedOutError(error),
    isCheckingAuth: isFetching,
    retryAuthCheck: () => void refetch(),
    login: loginMutation.mutate,
    setup: setupMutation.mutate,
    logout: logoutMutation.mutate,
    isLoggingOut: logoutMutation.isPending,
    isLoggingIn: loginMutation.isPending,
    isSettingUp: setupMutation.isPending,
    setupSucceeded: setupMutation.isSuccess,
    loginError: loginMutation.error,
    setupError: setupMutation.error,
    setIsAuthenticated,
  }
}
