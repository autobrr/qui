/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { getBootCacheGeneration, readCachedSupporter, saveCachedSupporter } from "@/lib/boot-cache"
import { useBootDeferred } from "@/lib/boot-defer"
import { LICENSE_PORTAL_URL, SUPPORTER_PRODUCT_NAME } from "@/lib/dodo-constants"
import { getLicenseErrorKey } from "@/lib/license-errors.ts"
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

type PremiumAccess = Awaited<ReturnType<typeof api.getLicensedThemes>>
type StoredLicense = Awaited<ReturnType<typeof api.getAllLicenses>>[number]

const PREMIUM_KEY = ["licenses"] as const
const LICENSES_KEY = ["licenses", "all"] as const

async function writeLicenses(queryClient: QueryClient, update: (licenses: StoredLicense[]) => StoredLicense[], granted?: string) {
  await queryClient.cancelQueries({ queryKey: PREMIUM_KEY })
  const licenses = update(queryClient.getQueryData<StoredLicense[]>(LICENSES_KEY) ?? [])
  queryClient.setQueryData<StoredLicense[]>(LICENSES_KEY, (old) => old && licenses)
  const active = licenses.filter((license) => license.status === "active")
  queryClient.setQueryData<PremiumAccess>(PREMIUM_KEY, (old) => old && {
    ...old,
    hasPremiumAccess: active.length > 0 && (old.hasPremiumAccess || granted !== undefined),
    isSupporter: active.some((license) => license.productName === SUPPORTER_PRODUCT_NAME) && (old.isSupporter || granted === SUPPORTER_PRODUCT_NAME),
  })
}

export const usePremiumAccess = () => {
  const deferred = useBootDeferred()
  const query = useQuery({
    queryKey: PREMIUM_KEY,
    queryFn: async () => {
      const generation = getBootCacheGeneration()
      const access = await api.getLicensedThemes()
      saveCachedSupporter(access.isSupporter, generation)
      return access
    },
    enabled: deferred,
    staleTime: 60 * 60 * 1000,
    refetchInterval: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    retry: 2,
  })

  if (!deferred && query.isPending) {
    return { ...query, isLoading: true }
  }

  return query
}

export const useActivateLicense = () => {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (licenseKey: string) => api.activateLicense(licenseKey),
    onSuccess: async (data, licenseKey) => {
      if (data.valid) {
        toast.success(t(data.productName === SUPPORTER_PRODUCT_NAME ? "themes.license.toasts.activationSuccessSupporter" : "themes.license.toasts.activationSuccessPremium"))
        const productName = data.productName ?? ""
        await writeLicenses(queryClient, (licenses) => [
          ...licenses.filter((license) => license.licenseKey !== licenseKey),
          { licenseKey, productName, status: "active", createdAt: licenses.find((license) => license.licenseKey === licenseKey)?.createdAt ?? new Date().toISOString() },
        ], productName)
        queryClient.invalidateQueries({ queryKey: PREMIUM_KEY })
        queryClient.invalidateQueries({ queryKey: ["builtin-themes"] })
      }
    },
    onError: (error: Error) => {
      const key = getLicenseErrorKey(error) ?? "themes.license.errors.generic"
      if (key === "themes.license.errors.activationLimit") {
        toast.error(t("themes.license.errors.limitReached"), {
          duration: 10_000,
          action: {
            label: t("themes.license.actions.openLicensePortal"),
            onClick: () => window.open(LICENSE_PORTAL_URL, "_blank", "noopener,noreferrer"),
          },
        })
        return
      }
      toast.error(t(key))
    },
  })
}

export const useDeleteLicense = () => {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (licenseKey: string) => api.deleteLicense(licenseKey),
    onSuccess: async (_data, licenseKey) => {
      toast.success(t("themes.license.toasts.removedFromMachine"))
      await writeLicenses(queryClient, (licenses) => licenses.filter((license) => license.licenseKey !== licenseKey))
      queryClient.invalidateQueries({ queryKey: PREMIUM_KEY })
      queryClient.invalidateQueries({ queryKey: ["builtin-themes"] })
    },
    onError: () => {
      toast.error(t("themes.license.errors.deleteFailed"))
    },
  })
}

export const useHasPremiumAccess = () => {
  const { data, isPending, isError } = usePremiumAccess()
  const [supporterAtLastVisit] = useState(readCachedSupporter)

  return {
    hasPremiumAccess: data?.hasPremiumAccess ?? false,
    isSupporter: data?.isSupporter ?? supporterAtLastVisit ?? false,
    setupAt: data?.setupAt,
    isLoading: isPending,
    isError,
  }
}

export const useLicenseDetails = () => {
  return useQuery({
    queryKey: LICENSES_KEY,
    queryFn: () => api.getAllLicenses(),
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  })
}
