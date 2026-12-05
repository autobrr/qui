/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { toast } from "sonner"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"

import { toastWithUndo } from "./toast-with-undo"

describe("toastWithUndo", () => {
  it("shows the message with an Undo button that runs the undo", () => {
    const success = vi.spyOn(toast, "success")
    const onUndo = vi.fn()

    toastWithUndo("Deleted Laptop", onUndo, "Other browsers move to Default.")

    expect(success).toHaveBeenCalledTimes(1)
    const [message, options] = success.mock.calls[0]
    expect(message).toBe("Deleted Laptop")
    expect(options?.description).toBe("Other browsers move to Default.")
    const action = options?.action
    if (typeof action !== "object" || action === null || !("onClick" in action)) throw new Error("the toast has no Undo action")
    expect(action.label).toBe("Undo")
    expect(onUndo).not.toHaveBeenCalled()
    Reflect.apply(action.onClick, undefined, [])
    expect(onUndo).toHaveBeenCalledTimes(1)
  })
})
