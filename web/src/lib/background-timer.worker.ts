/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

self.onmessage = (event: MessageEvent<number>) => {
  setInterval(() => self.postMessage(null), event.data)
}
