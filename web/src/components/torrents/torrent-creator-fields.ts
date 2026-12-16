/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { z } from "zod"
import type { TorrentCreatorTracker } from "@/types"
import { TorrentPieceSize } from "./piece-size"

export interface TrackerDraft extends TorrentCreatorTracker {
  id: number
  host?: string
  useActive?: boolean
  activeURLs?: string[]
  lookupStatus?: "loading" | "empty" | "error"
  lookupRun?: number
}

export function announceHost(announceURL: string): string {
  try {
    return new URL(announceURL.trim()).hostname
  } catch {
    return ""
  }
}

export function parseCreatorLines(input: string): string[] {
  return input.split("\n").map((line) => line.trim()).filter(Boolean)
}

export const creatorSettingsSchema = z.object({
  private: z.boolean().default(true),
  comment: z.string().default(""),
  source: z.string().default(""),
  startSeeding: z.boolean().default(true),
  format: z.enum(["v1", "v2", "hybrid"]).default("v1"),
  trackerMode: z.enum(["auto", "individual"]).default("auto"),
  pieceSize: z.enum(TorrentPieceSize).default(TorrentPieceSize.Auto),
  torrentFilePath: z.string().default(""),
  forceNewHash: z.boolean().default(false),
  includePatterns: z.string().default(""),
  excludePatterns: z.string().default(""),
  entropy: z.boolean().default(false),
  name: z.string().default(""),
  noDate: z.boolean().default(false),
  noCreator: z.boolean().default(false),
  maxPieceLength: z.enum(TorrentPieceSize).default(TorrentPieceSize.Auto),
})

export type CreatorSettings = z.infer<typeof creatorSettingsSchema>
export type CreatorValues = CreatorSettings & {
  sourcePath: string
  sourceHost?: "qui" | "qbittorrent"
  trackers: TrackerDraft[]
  urlSeeds: string
}

export function hasFilterConflict({ includePatterns, excludePatterns }: CreatorSettings): boolean {
  return includePatterns.trim() !== "" && excludePatterns.trim() !== ""
}

export const DEFAULT_CREATOR_VALUES: CreatorValues = {
  ...creatorSettingsSchema.parse({}),
  sourcePath: "",
  trackers: [],
  urlSeeds: "",
}

export const CREATOR_PRESETS_KEY = "qui-torrent-creator-presets"
