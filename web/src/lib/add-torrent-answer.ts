/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { AddTorrentResponse } from "@/types"

export class AddFailedError extends Error {
  readonly answer: AddTorrentResponse

  constructor(message: string, answer: AddTorrentResponse) {
    super(message)
    this.name = "AddFailedError"
    this.answer = answer
  }
}
