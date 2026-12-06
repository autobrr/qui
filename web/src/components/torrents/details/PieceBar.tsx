/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { computePieceBarColumns, computePieceBarFill } from "@/lib/piece-bar"
import { memo, useEffect, useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface PieceBarProps {
  pieceStates: number[] | undefined
  isLoading?: boolean
  isComplete?: boolean
}

function themeColor(element: Element, variable: string): string {
  return getComputedStyle(element).getPropertyValue(variable).trim()
}

function PieceLegend({ children }: { children: ReactNode }) {
  const { t } = useTranslation("torrents")
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        <ul className="space-y-1 text-xs">
          <li className="flex items-center gap-2"><span className="size-2.5 rounded-sm bg-success" />{t("generalTab.pieceLegend.have")}</li>
          <li className="flex items-center gap-2"><span className="size-2.5 rounded-sm bg-warning" />{t("generalTab.pieceLegend.downloading")}</li>
          <li className="flex items-center gap-2"><span className="size-2.5 rounded-sm bg-muted" />{t("generalTab.pieceLegend.missing")}</li>
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}

export const PieceBar = memo(function PieceBar({
  pieceStates,
  isLoading = false,
  isComplete = false,
}: PieceBarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!canvasRef.current || !containerRef.current) return
    if (!pieceStates || pieceStates.length === 0) return

    const canvas = canvasRef.current
    const container = containerRef.current
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    let rafId: number | undefined

    const draw = () => {
      const containerWidth = container.clientWidth
      if (containerWidth <= 0) return
      const finishedColor = themeColor(container, "--success")
      const downloadingColor = themeColor(container, "--warning")
      const emptyColor = themeColor(container, "--muted")

      const barHeight = 12

      const dpr = window.devicePixelRatio || 1
      canvas.width = containerWidth * dpr
      canvas.height = barHeight * dpr
      canvas.style.width = `${containerWidth}px`
      canvas.style.height = `${barHeight}px`
      const radius = 4 * dpr

      ctx.fillStyle = emptyColor
      ctx.beginPath()
      ctx.roundRect(0, 0, canvas.width, canvas.height, radius)
      ctx.fill()

      const columns = computePieceBarColumns(pieceStates, canvas.width)
      const columnWidth = canvas.width / columns.length

      columns.forEach((column, i) => {
        const left = Math.round(i * columnWidth)
        const right = Math.round((i + 1) * columnWidth)
        const { finishedPixels, downloadingPixels } = computePieceBarFill(column, canvas.height)
        const finishedTop = canvas.height - finishedPixels
        ctx.fillStyle = finishedColor
        ctx.fillRect(left, finishedTop, right - left, finishedPixels)
        ctx.fillStyle = downloadingColor
        ctx.fillRect(left, finishedTop - downloadingPixels, right - left, downloadingPixels)
      })

      ctx.globalCompositeOperation = "destination-in"
      ctx.beginPath()
      ctx.roundRect(0, 0, canvas.width, canvas.height, radius)
      ctx.fill()
      ctx.globalCompositeOperation = "source-over"
    }

    const scheduleDraw = () => {
      if (rafId != null) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(draw)
    }

    scheduleDraw()

    const view = container.ownerDocument.defaultView
    view?.addEventListener("themechange", scheduleDraw)

    const ResizeObserverImpl = (globalThis as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
    let observer: ResizeObserver | undefined
    if (ResizeObserverImpl) {
      observer = new ResizeObserverImpl(() => scheduleDraw())
      observer.observe(container)
    } else {
      view?.addEventListener("resize", scheduleDraw)
    }

    return () => {
      if (rafId != null) cancelAnimationFrame(rafId)
      observer?.disconnect()
      view?.removeEventListener("resize", scheduleDraw)
      view?.removeEventListener("themechange", scheduleDraw)
    }
  }, [pieceStates])

  if (isComplete && (!pieceStates || pieceStates.length === 0)) {
    return (
      <PieceLegend>
        <div className="w-full h-3 rounded bg-success" />
      </PieceLegend>
    )
  }

  if (isLoading || !pieceStates || pieceStates.length === 0) {
    return (
      <Skeleton ref={containerRef} className="h-3 w-full rounded bg-muted" />
    )
  }

  return (
    <PieceLegend>
      <div ref={containerRef} className="w-full">
        <canvas
          ref={canvasRef}
          className="w-full rounded"
        />
      </div>
    </PieceLegend>
  )
})
