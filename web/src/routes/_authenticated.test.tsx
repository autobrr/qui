/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
  RouterProvider
} from "@tanstack/react-router"
import { act, cleanup, render, screen } from "@testing-library/react"
import { useSyncExternalStore, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

interface AuthState {
  isAuthenticated: boolean
  isLoading: boolean
  serverUnreachable: boolean
  isCheckingAuth: boolean
  retryAuthCheck: () => void
}

const mocks = vi.hoisted(() => {
  let state: AuthState = {
    isAuthenticated: false,
    isLoading: false,
    serverUnreachable: false,
    isCheckingAuth: false,
    retryAuthCheck: () => {},
  }
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    setState: (next: Partial<AuthState>) => {
      state = { ...state, ...next }
      for (const listener of listeners) listener()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
})

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => useSyncExternalStore(mocks.subscribe, mocks.getState),
}))

vi.mock("@/components/layout/AppShellSkeleton", () => ({
  AppShellSkeleton: ({
    pathname,
    search,
    children,
  }: {
    pathname?: string
    search?: Record<string, unknown>
    children?: ReactNode
  }) => (
    <div data-testid="app-shell-skeleton" data-pathname={pathname ?? ""} data-search={JSON.stringify(search ?? {})}>
      {children}
    </div>
  ),
}))

vi.mock("@/components/layout/PagePending", () => ({
  RoutePending: () => <div data-testid="route-pending" />,
}))

vi.mock("@/components/layout/ServerUnreachable", () => ({
  ServerUnreachable: () => <div data-testid="server-unreachable" />,
}))

vi.mock("@/layouts/AppLayout", () => ({
  AppLayout: () => (
    <div data-testid="app-layout">
      <Outlet />
    </div>
  ),
}))

vi.mock("@/pages/NotFound", () => ({
  InShellNotFound: () => <div>Not found</div>,
}))

import { clearBootCache, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import type { InstanceResponse } from "@/types"
import { Route } from "./_authenticated"

interface LazyPageModule {
  [key: string]: unknown
  default: () => ReactNode
}

function deferredPage(label: string) {
  let resolveModule = () => {}
  let markStarted = () => {}
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const mod = new Promise<LazyPageModule>((resolve) => {
    resolveModule = () => resolve({ default: () => <main>{label}</main> })
  })
  const component = lazyRouteComponent(() => {
    markStarted()
    return mod
  })
  return { component, started, arrive: () => resolveModule() }
}

function renderAuthRouter(initialPath: string) {
  const AuthLayout = Route.options.component
  if (!AuthLayout) throw new Error("_authenticated route has no component")

  const staticData = { title: null }
  const login = deferredPage("Sign in")
  const rootRoute = createRootRoute({ staticData, component: Outlet })
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    staticData,
    beforeLoad: () => {
      throw redirect({ to: "/dashboard", replace: true })
    },
  })
  const authenticatedRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "_authenticated",
    staticData,
    component: AuthLayout,
  })
  const dashboardRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/dashboard",
    staticData,
    component: () => <main>Dashboard</main>,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => authenticatedRoute,
    path: "/settings",
    staticData,
    component: () => <main>Settings</main>,
  })
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    staticData,
    component: login.component,
  })

  const routeTree = rootRoute.addChildren([
    indexRoute,
    authenticatedRoute.addChildren([dashboardRoute, settingsRoute]),
    loginRoute,
  ])

  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  const originalNavigate = router.navigate.bind(router)
  let navigateCalls = 0
  const navigateSpy = vi.spyOn(router, "navigate").mockImplementation((options) => {
    navigateCalls += 1
    if (navigateCalls > 5) {
      return Promise.resolve()
    }
    return originalNavigate(options)
  })

  render(<RouterProvider router={router} />)
  return { router, login, navigateSpy }
}

beforeEach(() => {
  localStorage.clear()
  setSignedInHint(false)
  clearBootCache()
  mocks.setState({
    isAuthenticated: false,
    isLoading: false,
    serverUnreachable: false,
    isCheckingAuth: false,
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("_authenticated layout", () => {
  it("navigates to lazy /login once when logged out instead of looping", async () => {
    const { router, login, navigateSpy } = renderAuthRouter("/")

    await login.started
    expect(navigateSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      login.arrive()
    })

    expect(await screen.findByText("Sign in")).toBeTruthy()
    expect(router.state.location.pathname).toBe("/login")
    expect(navigateSpy).toHaveBeenCalledTimes(1)
  })

  it("passes pathname and search to AppShellSkeleton while loading, then redirects once when logged out", async () => {
    mocks.setState({ isLoading: true, isAuthenticated: false })

    const { router, login, navigateSpy } = renderAuthRouter("/settings?tab=general")

    const skeleton = await screen.findByTestId("app-shell-skeleton")
    expect(skeleton.getAttribute("data-pathname")).toBe("/settings")
    expect(skeleton.getAttribute("data-search")).toBe(JSON.stringify({ tab: "general" }))
    expect(screen.getByTestId("route-pending")).toBeTruthy()
    expect(navigateSpy).not.toHaveBeenCalled()

    await act(async () => {
      mocks.setState({ isLoading: false, isAuthenticated: false })
    })

    await login.started
    expect(navigateSpy).toHaveBeenCalledTimes(1)

    await act(async () => {
      login.arrive()
    })

    expect(await screen.findByText("Sign in")).toBeTruthy()
    expect(router.state.location.pathname).toBe("/login")
    expect(navigateSpy).toHaveBeenCalledTimes(1)
  })

  it("mounts AppLayout optimistically when signed-in hint and boot cache exist, then falls back on failure", async () => {
    setSignedInHint(true)
    saveCachedInstances([{
      id: 1,
      name: "Main",
      host: "",
      username: "",
      tlsSkipVerify: false,
      hasLocalFilesystemAccess: false,
      capabilities: { read: false, identity: false, trustedIdentity: false, write: false, content: false },
      filesystemMode: "none",
      useHardlinks: false,
      hardlinkBaseDir: "",
      hardlinkDirPreset: "flat",
      useReflinks: false,
      fallbackToRegularMode: false,
      isActive: true,
      connected: true,
      hasDecryptionError: false,
      sortOrder: 0,
      reannounceSettings: {
        enabled: false,
        initialWaitSeconds: 7,
        reannounceIntervalSeconds: 7,
        maxAgeSeconds: 600,
        maxRetries: 50,
        aggressive: false,
        monitorAll: false,
        excludeCategories: false,
        categories: [],
        excludeTags: false,
        tags: [],
        excludeTrackers: false,
        trackers: [],
      },
    } satisfies InstanceResponse])
    mocks.setState({ isLoading: true, isAuthenticated: false })

    renderAuthRouter("/dashboard")

    expect(await screen.findByTestId("app-layout")).toBeTruthy()
    expect(screen.queryByTestId("app-shell-skeleton")).toBeNull()

    await act(async () => {
      mocks.setState({ isLoading: false, serverUnreachable: true })
    })

    expect(await screen.findByTestId("server-unreachable")).toBeTruthy()
  })
})
