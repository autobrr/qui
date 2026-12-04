/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { queryOptions } from "@tanstack/react-query"

import { api } from "@/lib/api"

export const applicationInfoQuery = queryOptions({
  queryKey: ["application-info"],
  queryFn: () => api.getApplicationInfo(),
  staleTime: 30 * 1000,
})

export const apiKeysQuery = queryOptions({
  queryKey: ["apiKeys"],
  queryFn: () => api.getApiKeys(),
  staleTime: 30 * 1000,
})

export const clientApiKeysQuery = queryOptions({
  queryKey: ["clientApiKeys"],
  queryFn: () => api.getClientApiKeys(),
  staleTime: 30 * 1000,
  retry: (failureCount, error) => !error.message?.includes("404") && failureCount < 3,
})

export const arrInstancesQuery = queryOptions({
  queryKey: ["arrInstances"],
  queryFn: () => api.listArrInstances(),
  staleTime: 30 * 1000,
})

export const externalProgramsQuery = queryOptions({
  queryKey: ["externalPrograms"],
  queryFn: () => api.listExternalPrograms(),
  staleTime: 30 * 1000,
})

export const notificationTargetsQuery = queryOptions({
  queryKey: ["notificationTargets"],
  queryFn: () => api.listNotificationTargets(),
  staleTime: 30 * 1000,
})

export const notificationEventsQuery = queryOptions({
  queryKey: ["notificationEvents"],
  queryFn: () => api.listNotificationEvents(),
  staleTime: 5 * 60 * 1000,
})
