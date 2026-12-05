/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { closestCenter, type ClientRect, type CollisionDetection, type DroppableContainer, type DroppableContainers, type SensorContext, type UniqueIdentifier } from "@dnd-kit/core"
import { describe, expect, it } from "vitest"

import { closestLeadingEdge, verticalListKeyboardCoordinates } from "./vertical-sort"

const GAP = 6

function column(heights: number[]) {
  const rects = new Map<number, ClientRect>()
  let top = 0
  heights.forEach((height, index) => {
    rects.set(index, { top, bottom: top + height, height, left: 0, right: 600, width: 600 })
    top += height + GAP
  })
  return rects
}

function target(detect: CollisionDetection, heights: number[], dragged: number, offset: number) {
  const droppableRects = column(heights)
  const start = droppableRects.get(dragged)!
  const collisionRect = { ...start, top: start.top + offset, bottom: start.bottom + offset }
  const droppableContainers = heights.map((_height, id) => ({ id }) as DroppableContainer)
  const active = { id: dragged } as Parameters<CollisionDetection>[0]["active"]
  return detect({ active, collisionRect, droppableRects, droppableContainers, pointerCoordinates: null })[0]?.id
}

describe("closestLeadingEdge", () => {
  const tallThird = [40, 40, 200, 40]

  it("puts a tall row first when the list edge stops it at the top", () => {
    expect(target(closestLeadingEdge, tallThird, 2, -92)).toBe(0)
  })

  it("puts a tall row last when the list edge stops it at the bottom", () => {
    expect(target(closestLeadingEdge, tallThird, 2, 46)).toBe(3)
  })

  it("follows the bottom edge of a tall row down past several short rows", () => {
    expect(target(closestLeadingEdge, [60, 60, 200, 60, 60, 60, 60], 2, 210)).toBe(5)
  })

  it("follows the top edge of a tall row up past several short rows", () => {
    expect(target(closestLeadingEdge, [60, 60, 60, 60, 200, 60, 60], 4, -210)).toBe(1)
  })

  it("keeps a short row in place until it passes half of the next row", () => {
    expect(target(closestLeadingEdge, [40, 200, 40], 0, 100)).toBe(0)
    expect(target(closestLeadingEdge, [40, 200, 40], 0, 110)).toBe(1)
  })

  it("picks the same row as the closest center when every row has one height", () => {
    const heights = [40, 40, 40, 40, 40, 40]
    for (const dragged of heights.keys()) {
      for (let offset = -300; offset <= 300; offset += 10) {
        expect(target(closestLeadingEdge, heights, dragged, offset)).toBe(target(closestCenter, heights, dragged, offset))
      }
    }
  })
})

function pressKeys(heights: number[], dragged: number, keys: string[]) {
  const droppableRects = column(heights)
  const containers = heights.map((_height, id) => ({ id, disabled: false, node: { current: document.createElement("li") }, data: { current: { sortable: { containerId: "list", index: id } } } }) as unknown as DroppableContainer)
  const droppableContainers = Object.assign(new Map(containers.map((container) => [container.id, container])), { getEnabled: () => containers }) as unknown as DroppableContainers
  const active = { id: dragged, data: containers[dragged].data } as NonNullable<SensorContext["active"]>
  let collisionRect = droppableRects.get(dragged)!
  let overId: UniqueIdentifier = dragged
  const visited: UniqueIdentifier[] = []
  for (const code of keys) {
    const context = { active, over: { id: overId }, collisionRect, droppableRects, droppableContainers, scrollableAncestors: [] } as unknown as SensorContext
    const event = { code, preventDefault: () => {} } as KeyboardEvent
    const coordinates = verticalListKeyboardCoordinates(event, { active: dragged, currentCoordinates: { x: collisionRect.left, y: collisionRect.top }, context })
    if (coordinates) {
      collisionRect = { ...collisionRect, top: coordinates.y, bottom: coordinates.y + collisionRect.height }
      overId = closestLeadingEdge({ active, collisionRect, droppableRects, droppableContainers: containers, pointerCoordinates: null })[0].id
    }
    visited.push(overId)
  }
  return visited
}

describe("verticalListKeyboardCoordinates", () => {
  const press = (key: string, times: number) => Array.from({ length: times }, () => key)

  it("steps a tall first row down one place per press to the last place", () => {
    expect(pressKeys([611, 58, 58, 58, 58], 0, press("ArrowDown", 6))).toEqual([1, 2, 3, 4, 4, 4])
  })

  it("steps a tall last row up one place per press to the first place", () => {
    expect(pressKeys([58, 58, 58, 58, 611], 4, press("ArrowUp", 6))).toEqual([3, 2, 1, 0, 0, 0])
  })

  it("lands each row on the place that the presses count to, whatever the heights", () => {
    const lists = [[40, 40, 40, 40], [40, 200, 40, 40, 40], [611, 58, 58, 58, 58], [58, 58, 611, 58, 58, 58, 58], [300, 20, 500, 20, 90]]
    for (const heights of lists) {
      const last = heights.length - 1
      for (const dragged of heights.keys()) {
        for (let presses = 1; presses <= heights.length; presses++) {
          expect(pressKeys(heights, dragged, press("ArrowDown", presses)).at(-1)).toBe(Math.min(dragged + presses, last))
          expect(pressKeys(heights, dragged, press("ArrowUp", presses)).at(-1)).toBe(Math.max(dragged - presses, 0))
        }
        expect(pressKeys(heights, dragged, [...press("ArrowDown", 2), ...press("ArrowUp", 2)]).at(-1)).toBe(Math.min(dragged, Math.max(last - 2, 0)))
      }
    }
  })

  it("leaves the row in place on a key that is not up or down", () => {
    expect(pressKeys([40, 40, 40], 1, ["ArrowLeft", "ArrowRight"])).toEqual([1, 1])
  })
})
