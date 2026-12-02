/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Snail, Turtle } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { poseOf } from "./rabbit-pose"
import { FIELD_HEIGHT, FIELD_WIDTH, OBSTACLE_SIZE, RABBIT_SIZE, RABBIT_X, scoreOf } from "./rabbit-run"
import { jumpRabbit, resetRabbitRun, useRabbitRun } from "./rabbit-run-store"
import { RunningRabbit } from "./RunningRabbit"

const OBSTACLE_ICON = { turtle: Turtle, snail: Snail }
const JUMP_KEYS = new Set([" ", "ArrowUp"])
const PEBBLES = [0, 9, 23, 31, 47, 58, 72, 86]

function RabbitRunField() {
  const { t } = useTranslation("common")
  const game = useRabbitRun()

  return (
    <>
      <div className="flex justify-between font-mono text-sm tabular-nums">
        <span>{t("konami.score", { score: scoreOf(game) })}</span>
        <span>{t("konami.best", { score: game.best })}</span>
      </div>
      <button
        type="button"
        data-testid="rabbit-run-field"
        aria-label={t("konami.hint")}
        className="relative aspect-[5/2] w-full touch-manipulation overflow-hidden border-b-2 border-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={jumpRabbit}
        onKeyDown={(event) => {
          if (!JUMP_KEYS.has(event.key)) return
          event.preventDefault()
          jumpRabbit()
        }}
      >
        {PEBBLES.map((pebble) => (
          <span
            key={pebble}
            className="absolute bottom-1 h-px w-[2%] bg-muted-foreground"
            style={{ left: `${(pebble - (game.distance % FIELD_WIDTH) + FIELD_WIDTH) % FIELD_WIDTH}%` }}
          />
        ))}
        <span
          data-testid="rabbit-run-rabbit"
          className="absolute aspect-square"
          style={{ left: `${RABBIT_X}%`, width: `${RABBIT_SIZE}%`, bottom: `${(game.height / FIELD_HEIGHT) * 100}%` }}
        >
          <RunningRabbit pose={poseOf(game)} />
        </span>
        {game.obstacles.map((obstacle) => {
          const Icon = OBSTACLE_ICON[obstacle.kind]
          return (
            <Icon
              key={obstacle.id}
              className="absolute bottom-0 aspect-square h-auto"
              style={{ left: `${obstacle.x}%`, width: `${OBSTACLE_SIZE[obstacle.kind]}%` }}
            />
          )
        })}
        {game.phase === "over" && (
          <span className="absolute inset-0 flex items-center justify-center font-mono text-2xl font-bold">
            {t("konami.gameOver")}
          </span>
        )}
      </button>
    </>
  )
}

interface RabbitRunDialogProps {
  open: boolean
  onClose: () => void
}

export function RabbitRunDialog({ open, onClose }: RabbitRunDialogProps) {
  const { t } = useTranslation("common")

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return
        resetRabbitRun()
        onClose()
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("konami.title")}</DialogTitle>
          <DialogDescription>{t("konami.hint")}</DialogDescription>
        </DialogHeader>
        <RabbitRunField />
      </DialogContent>
    </Dialog>
  )
}
