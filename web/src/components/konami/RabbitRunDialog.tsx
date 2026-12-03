/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Snail, Turtle } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { leaveKonamiEgg } from "@/lib/konami-egg"
import { poseOf } from "./rabbit-pose"
import { FIELD_HEIGHT, FIELD_WIDTH, OBSTACLE, RABBIT_SIZE, RABBIT_X, scoreOf, type ObstacleKind } from "./rabbit-run"
import { jumpRabbit, resetRabbitRun, useBestScore, useRabbitRun } from "./rabbit-run-store"
import { RunningRabbit } from "./RunningRabbit"

const OBSTACLE_ICON = { turtle: Turtle, snail: Snail }
const JUMP_KEYS = new Set([" ", "ArrowUp"])
const PEBBLES = [0, 9, 23, 31, 47, 58, 72, 86]

function ObstacleMark({ kind }: { kind: ObstacleKind }) {
  if (kind === "stack") {
    return (
      <>
        <Snail className="aspect-square h-auto w-[77%]" />
        <Turtle className="-mt-[34%] aspect-square h-auto w-full" />
      </>
    )
  }
  const Icon = OBSTACLE_ICON[kind]
  return <Icon className="aspect-square h-auto w-full" />
}

function RabbitRunField() {
  const { t } = useTranslation("common")
  const game = useRabbitRun()
  const best = useBestScore()

  return (
    <>
      <div className="flex justify-between font-mono text-sm tabular-nums">
        <span>{t("konami.score", { score: scoreOf(game) })}</span>
        <span>{t("konami.best", { score: best })}</span>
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
        {game.obstacles.map((obstacle) => (
          <span
            key={obstacle.id}
            data-testid={`rabbit-run-${obstacle.kind}`}
            className="absolute bottom-0 flex flex-col items-center"
            style={{ left: `${obstacle.x}%`, width: `${OBSTACLE[obstacle.kind].width}%` }}
          >
            <ObstacleMark kind={obstacle.kind} />
          </span>
        ))}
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
      <DialogContent className="select-none [-webkit-touch-callout:none] sm:max-w-2xl">
        <DialogHeader className="pt-4 sm:pt-0">
          <DialogTitle>{t("konami.title")}</DialogTitle>
          <DialogDescription>{t("konami.hint")}</DialogDescription>
        </DialogHeader>
        <RabbitRunField />
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="absolute top-2.5 left-3.5 sm:right-12 sm:left-auto"
          onClick={() => {
            resetRabbitRun()
            leaveKonamiEgg()
          }}
        >
          {t("konami.leave")}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
