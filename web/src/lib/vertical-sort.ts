/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ClientRect, CollisionDetection, KeyboardCoordinateGetter } from "@dnd-kit/core"

export const closestLeadingEdge: CollisionDetection = ({ active, collisionRect, droppableRects, droppableContainers }) => {
  const movingDown = collisionRect.top > (droppableRects.get(active.id)?.top ?? collisionRect.top)
  const edge = (rect: ClientRect) => movingDown ? rect.bottom : rect.top
  return droppableContainers.flatMap((droppableContainer) => {
    const rect = droppableRects.get(droppableContainer.id)
    if (!rect) return []
    return [{ id: droppableContainer.id, data: { droppableContainer, value: Math.abs(edge(rect) - edge(collisionRect)) } }]
  }).sort((a, b) => a.data.value - b.data.value)
}

const STEP: Partial<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 }

export const verticalListKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context: { active, over, collisionRect, droppableRects, droppableContainers } }) => {
  const step = STEP[event.code]
  if (step === undefined || !active || !collisionRect) return
  event.preventDefault()
  const rows = droppableContainers.getEnabled()
    .flatMap((container) => {
      const rect = droppableRects.get(container.id)
      return rect ? [{ id: container.id, rect }] : []
    })
    .sort((a, b) => a.rect.top - b.rect.top)
  const start = rows.find((row) => row.id === active.id)
  const next = rows[rows.findIndex((row) => row.id === (over?.id ?? active.id)) + step]
  if (!start || !next) return
  return { x: collisionRect.left, y: next.rect.top > start.rect.top ? next.rect.bottom - collisionRect.height : next.rect.top }
}
