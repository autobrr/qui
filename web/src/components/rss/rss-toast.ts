/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { toast } from "sonner"

export function toastFailure(title: string, error: unknown): void {
  toast.error(title, error instanceof Error && error.message ? { description: error.message } : undefined)
}
