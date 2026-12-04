/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { connectionTestReason, instanceConnection, instanceInitials, markInstanceConnected } from "../instances"

describe("instanceInitials", () => {
  it.each([
    { names: ["main", "secondary", "seedbox", "test"], want: ["MA", "SE", "SD", "TE"] },
    { names: ["qbit1", "qbit2", "qbit10", "qbit11"], want: ["Q1", "Q2", "10", "11"] },
    { names: ["Stub 1", "Stub 02", "home-nas"], want: ["S1", "S2", "HN"] },
    { names: ["qbit-us-1", "qbit-us-2", "qbit-eu-1"], want: ["Q1", "Q2", "QE"] },
    { names: ["qbit-movies", "qbit-tv", "qbit-music"], want: ["QM", "QT", "QU"] },
    { names: ["Home (NAS)", "Seedbox [EU]", "qbit/tv"], want: ["HN", "SE", "QT"] },
    { names: ["A4", "A2", "A", "a", "aa", "aa"], want: ["A4", "A2", "A", "A1", "AA", "A3"] },
    { names: ["x", "", "下载机", "🙂"], want: ["X", "", "下载", ""] },
  ])("$names", ({ names, want }) => {
    expect(instanceInitials(names)).toEqual(want)
  })
})

describe("instanceConnection", () => {
  it.each([
    ["off while disabled, also during a check", { isActive: false, connected: false }, true, "off"],
    ["connected once the server says so", { isActive: true, connected: true }, false, "connected"],
    ["connecting while a check runs", { isActive: true, connected: false }, true, "connecting"],
    ["disconnected when no check runs", { isActive: true, connected: false }, false, "disconnected"],
  ] as const)("%s", (_name, instance, checking, want) => {
    expect(instanceConnection(instance, checking)).toBe(want)
  })
})

describe("connectionTestReason", () => {
  it("prefers the message, then the error field of the answer", () => {
    expect(connectionTestReason({ connected: true, message: "Connection successful" })).toBe("Connection successful")
    expect(connectionTestReason({ connected: false, message: "", error: "connection refused" } as { connected: boolean; message: string })).toBe("connection refused")
    expect(connectionTestReason({ connected: false, message: "" })).toBe("")
  })
})

describe("markInstanceConnected", () => {
  it("changes only the instance with the id", () => {
    const instances = [{ id: 1, connected: false }, { id: 2, connected: false }]
    expect(markInstanceConnected(instances, 2, true)).toEqual([{ id: 1, connected: false }, { id: 2, connected: true }])
  })
})
