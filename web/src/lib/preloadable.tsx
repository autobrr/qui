/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore, type ComponentType } from "react"

type Loaded<P> = { Component: ComponentType<P> } | { error: unknown }

export interface Preloadable<P> {
  (props: P): React.ReactNode
  preload: () => Promise<void>
  useLoaded: () => boolean
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loaded: Loaded<P> | null = null
  let attempt: Promise<{ error: unknown } | null> | null = null
  const listeners = new Set<() => void>()

  const publish = (next: Loaded<P>) => {
    loaded = next
    for (const listener of listeners) listener()
  }

  const start = () => {
    attempt ??= load().then(
      (Component) => {
        publish({ Component })
        return null
      },
      (error: unknown) => {
        attempt = null
        return { error }
      }
    )
    return attempt
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  function PreloadableComponent(props: P) {
    const current = useSyncExternalStore(subscribe, () => loaded)
    if (current === null) {
      void start().then((failure) => {
        if (failure) publish(failure)
      })
      return null
    }
    if ("error" in current) throw current.error
    return <current.Component {...props} />
  }

  return Object.assign(PreloadableComponent, {
    preload: async () => {
      await start()
    },
    useLoaded: () => useSyncExternalStore(subscribe, () => loaded !== null && "Component" in loaded),
  })
}
