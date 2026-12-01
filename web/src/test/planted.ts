/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

const name = "Planted.Show.S01.1080p.WEB-DL-PLANTGRP"
const path = "/data/planted-path"

export const planted = {
  name,
  hash: "0123456789abcdef0123456789abcdef01234567",
  tracker: "planted-tracker.example.invalid",
  indexer: "PlantedIndexer",
  category: "planted-category",
  tag: "planted-tag",
  path,
  message: `${name}: ${path}`,
}

export function plantedValuesIn(text: string | null | undefined): string[] {
  const shown = (text ?? "").toLowerCase()
  return [...Object.values(planted), planted.hash.slice(0, 8)].filter(value => shown.includes(value.toLowerCase()))
}
