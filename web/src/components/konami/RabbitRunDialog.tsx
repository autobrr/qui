/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "./rabbit-run.css"
import { ArrowRight, Pause, Play, RotateCcw, Shield, Trophy, Volume2, VolumeX, X } from "lucide-react"
import { useRef } from "react"
import { useTranslation } from "react-i18next"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { poseOf } from "./rabbit-pose"
import { CARROT_HEIGHT, FIELD_HEIGHT, FIRST_OBSTACLE_X, OBSTACLE, RABBIT_SIZE, RABBIT_X, RESTART_MS, SHIELD_COST, hasCarrot, scoreOf, type RabbitRun } from "./rabbit-run"
import { jumpRabbit, pauseRabbit, toggleRabbitSound, useBestScore, useRabbitRun, useRabbitSound } from "./rabbit-run-store"
import { RabbitLandscape } from "./RabbitLandscape"
import { Carrot, Critter } from "./RabbitSprites"
import { RunningRabbit } from "./RunningRabbit"

const INTRO = [{ id: 1, kind: "snail", x: FIRST_OBSTACLE_X, collected: false }] as const

function Track({ game }: { game: RabbitRun }) {
  const obstacles = game.distance === 0 ? INTRO : game.obstacles
  return (
    <span className="absolute inset-x-0 top-0" style={{ height: `${FIELD_HEIGHT}cqw` }} aria-hidden="true">
      <span
        data-testid="rabbit-run-rabbit"
        data-rabbit="runner"
        className="absolute bottom-0 aspect-square"
        style={{ left: `${RABBIT_X}%`, width: `${RABBIT_SIZE}%`, translate: `0 ${-game.height}cqw` }}
      >
        <span data-rabbit="bubble" data-charged={game.carrots === SHIELD_COST} />
        <RunningRabbit pose={poseOf(game)} />
        {game.phase === "running" && game.height === 0 && <span data-rabbit="dust" />}
        {game.carrots > 0 && <span key={game.carrots} data-rabbit="burst" />}
      </span>
      {obstacles.map(obstacle => (
        <span
          key={obstacle.id}
          data-testid={`rabbit-run-${obstacle.kind}`}
          data-rabbit="critter"
          className="absolute left-0"
          style={{ transform: `translateX(${obstacle.x}cqw)`, width: `${OBSTACLE[obstacle.kind].width}%`, bottom: `${OBSTACLE[obstacle.kind].bottom}cqw` }}
        >
          <Critter kind={obstacle.kind} />
          {hasCarrot(obstacle, game.carrots) && (
            <span data-rabbit="carrot" style={{ bottom: `${CARROT_HEIGHT}cqw` }}><Carrot /></span>
          )}
        </span>
      ))}
    </span>
  )
}

function Prompt({ game }: { game: RabbitRun }) {
  const { t } = useTranslation("common")
  if (game.phase === "running") return null
  const over = game.phase === "over"
  const paused = game.phase === "paused"
  const title = over ? t("konami.gameOver") : paused ? t("shortcuts.commands.pause") : t("konami.title")
  return (
    <span data-rabbit="prompt" role="status">
      <span data-rabbit="title" data-long={title.length > 13}>{title}</span>
      {(!over || game.restMs >= RESTART_MS) && (
        <span data-rabbit="prompt-action">
          {over ? <RotateCcw /> : <Play fill="currentColor" />}
          {over ? t("kit.retry") : paused ? t("shortcuts.commands.resume") : t("konami.hint")}
        </span>
      )}
    </span>
  )
}

function RabbitRunField() {
  const { t } = useTranslation("common")
  const game = useRabbitRun()
  const best = useBestScore()
  const sound = useRabbitSound()
  const field = useRef<HTMLButtonElement>(null)
  const paused = game.phase === "paused"
  const pauseLabel = paused ? t("shortcuts.commands.resume") : t("shortcuts.commands.pause")

  function togglePause() {
    if (paused) jumpRabbit()
    else pauseRabbit()
    field.current?.focus()
  }

  return (
    <>
      <button
        ref={field}
        type="button"
        data-testid="rabbit-run-field"
        aria-label={paused ? pauseLabel : game.phase === "over" ? t("kit.retry") : t("konami.hint")}
        data-rabbit="field"
        className="relative w-full touch-manipulation overflow-hidden"
        data-phase={game.phase}
        onPointerDown={(event) => {
          if (event.button > 0) return
          jumpRabbit()
        }}
        onClick={(event) => {
          if (event.detail === 0) jumpRabbit()
        }}
        onKeyDown={(event) => {
          if (event.key.toLowerCase() === "p" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            if (!event.repeat) togglePause()
            return
          }
          if (event.key !== " " && event.key !== "ArrowUp" && event.key !== "Enter") return
          event.preventDefault()
          if (!event.repeat) jumpRabbit()
        }}
      >
        <RabbitLandscape distance={game.distance} />
        <Track game={game} />
        <Prompt game={game} />
      </button>
      <div data-rabbit="hud" className="flex items-center">
        <span>{t("konami.score", { score: scoreOf(game) })}</span>
        <span data-rabbit="best" className="flex items-center gap-1"><Trophy />{t("konami.best", { score: best })}</span>
        <div className="ml-auto flex items-center">
          {typeof AudioContext !== "undefined" && (
            <button
              type="button"
              aria-label={t("konami.sound")}
              role="switch"
              aria-checked={sound}
              onClick={() => {
                toggleRabbitSound()
                field.current?.focus()
              }}
            >
              {sound ? <Volume2 /> : <VolumeX />}
            </button>
          )}
          <button type="button" disabled={game.phase !== "running" && !paused} aria-label={pauseLabel} aria-keyshortcuts="P" onClick={togglePause}>
            {paused ? <Play /> : <Pause />}
          </button>
          <DialogClose aria-label={t("actions.close")}><X /></DialogClose>
        </div>
      </div>
      <DialogDescription data-rabbit="meter">
        <span className="flex shrink-0 items-center" role="meter" aria-label={t("konami.shield")} aria-valuenow={game.carrots} aria-valuemin={0} aria-valuemax={SHIELD_COST}>
          {Array.from({ length: SHIELD_COST }, (_, i) => <span key={i} data-filled={game.carrots > i}><Carrot /></span>)}
          <ArrowRight />
          <Shield data-filled={game.carrots === SHIELD_COST} />
        </span>
        {t("konami.shield")}
      </DialogDescription>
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
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} data-rabbit="run" className="gap-0 overflow-hidden p-0 select-none [-webkit-touch-callout:none]">
        <DialogTitle className="sr-only">{t("konami.title")}</DialogTitle>
        <RabbitRunField />
      </DialogContent>
    </Dialog>
  )
}
