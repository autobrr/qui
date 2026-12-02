/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { tags } from "@lezer/highlight"

export const codeHighlightClasses = [
  { tag: tags.propertyName, class: "text-foreground" },
  { tag: tags.string, class: "text-chart-text-2" },
  { tag: [tags.number, tags.bool, tags.null], class: "text-chart-text-3" },
  { tag: tags.heading, class: "text-chart-text-1" },
]
