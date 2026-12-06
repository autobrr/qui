/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createMemoryHistory, createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet, RouterProvider } from "@tanstack/react-router"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import { PagePending } from "@/components/layout/PagePending"
import "@/i18n"
import { showPendingOnFirstLoadOnly } from "./route-pending"

afterEach(cleanup)

interface PageModule { [key: string]: unknown; default: () => React.ReactNode }

const staticData = { title: null }

function slowPage(text: string) {
  let start = () => {}
  let arrive = () => {}
  const started = new Promise<void>((resolve) => { start = resolve })
  const module = new Promise<PageModule>((resolve) => { arrive = () => resolve({ default: () => <p>{text}</p> }) })
  const component = lazyRouteComponent(() => {
    start()
    return module
  })
  return { component, started, arrive: () => arrive() }
}

function renderApp(path: string) {
  const first = slowPage("First page")
  const next = slowPage("Next page")
  const outside = slowPage("Sign in")
  const rootRoute = createRootRoute({ staticData, beforeLoad: () => {}, component: Outlet })
  const shellRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: "_authenticated",
    staticData,
    beforeLoad: () => {},
    component: () => (
      <>
        <header>Shell</header>
        <main><Outlet /></main>
      </>
    ),
  })
  const routeTree = rootRoute.addChildren([
    shellRoute.addChildren([
      createRoute({ getParentRoute: () => shellRoute, path: "/first", staticData: { title: { titleKey: "nav.settings", titleNs: "common" } }, component: first.component }),
      createRoute({ getParentRoute: () => shellRoute, path: "/next", staticData, component: next.component }),
    ]),
    createRoute({ getParentRoute: () => rootRoute, path: "/login", staticData, component: outside.component }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingComponent: PagePending,
  })
  showPendingOnFirstLoadOnly(router, "/_authenticated")
  render(<RouterProvider router={router} />)
  return { router, first, next, outside }
}

it("shows the shell, the page title and a busy page area while the first page loads", async () => {
  const { first } = renderApp("/first")

  await waitFor(() => expect(screen.getByRole("main").querySelector("[role=status][aria-busy=true]")).not.toBeNull(), { timeout: 300 })
  expect(screen.getByText("Shell")).toBeTruthy()
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy()

  first.arrive()
  expect(await screen.findByText("First page")).toBeTruthy()
  expect(screen.queryByRole("status")).toBeNull()
})

it("keeps the page on screen while the next page loads", async () => {
  const { router, first, next } = renderApp("/first")
  first.arrive()
  await screen.findByText("First page")

  await act(async () => {
    router.history.push("/next")
    await next.started
  })

  expect(screen.getByText("First page")).toBeTruthy()
  expect(screen.queryByRole("status")).toBeNull()

  next.arrive()
  expect(await screen.findByText("Next page")).toBeTruthy()
})

it("shows no page skeleton outside the shell", async () => {
  const { outside } = renderApp("/login")
  await outside.started

  expect(screen.queryByRole("status")).toBeNull()

  outside.arrive()
  expect(await screen.findByText("Sign in")).toBeTruthy()
})

it("shows the shell and a busy page area for the first page after the sign-in page", async () => {
  const { router, first, outside } = renderApp("/login")
  outside.arrive()
  await screen.findByText("Sign in")

  await act(async () => {
    router.history.push("/first")
    await first.started
  })

  await waitFor(() => expect(screen.getByRole("main").querySelector("[role=status][aria-busy=true]")).not.toBeNull(), { timeout: 300 })
  expect(screen.queryByText("Sign in")).toBeNull()

  first.arrive()
  expect(await screen.findByText("First page")).toBeTruthy()
})
