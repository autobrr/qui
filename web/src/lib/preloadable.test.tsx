/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, cleanup, render, screen } from "@testing-library/react"
import { Component, type ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"

import { preloadable } from "./preloadable"

function Greeting({ name }: { name: string }) {
  return <p>hello {name}</p>
}

class Boundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null }

  static getDerivedStateFromError(error: Error) {
    return { message: error.message }
  }

  render() {
    return this.state.message === null ? this.props.children : <p>failed: {this.state.message}</p>
  }
}

afterEach(cleanup)

it("shows a preloaded component in its first render", async () => {
  const Lazy = preloadable(() => Promise.resolve(Greeting))
  await Lazy.preload()

  render(<Lazy name="first" />)

  expect(screen.getByText("hello first")).toBeTruthy()
})

it("starts the load when it renders, and shows the component when the load ends", async () => {
  const load = vi.fn(() => Promise.resolve(Greeting))
  const Lazy = preloadable(load)

  const { container, rerender } = render(<Lazy name="later" />)
  rerender(<Lazy name="later" />)

  expect(container.childElementCount).toBe(0)
  expect(await screen.findByText("hello later")).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(1)
})

it("gives the error boundary a load that fails while the component is on screen", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  const Lazy = preloadable<{ name: string }>(() => Promise.reject(new Error("chunk is gone")))

  render(<Boundary><Lazy name="never" /></Boundary>)

  expect(await screen.findByText("failed: chunk is gone")).toBeTruthy()
  logged.mockRestore()
})

it("keeps a failed preload away from the page, and loads again for the next render", async () => {
  const load = vi.fn<() => Promise<typeof Greeting>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(Greeting)
  const Lazy = preloadable(load)
  function Root({ open }: { open: boolean }) {
    const loaded = Lazy.useLoaded()
    return open || loaded ? <Lazy name="again" /> : <p>closed</p>
  }
  const { rerender } = render(<Boundary><Root open={false} /></Boundary>)

  await Lazy.preload()
  expect(screen.getByText("closed")).toBeTruthy()

  rerender(<Boundary><Root open /></Boundary>)
  expect(await screen.findByText("hello again")).toBeTruthy()
})

it("tells a closed root when the preload ends", async () => {
  const Lazy = preloadable(() => Promise.resolve(Greeting))
  function Root() {
    return Lazy.useLoaded() ? <Lazy name="ready" /> : <p>closed</p>
  }
  render(<Root />)
  expect(screen.getByText("closed")).toBeTruthy()

  await act(() => Lazy.preload())

  expect(screen.getByText("hello ready")).toBeTruthy()
})
