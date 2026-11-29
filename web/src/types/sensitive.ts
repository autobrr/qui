/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

declare const sensitive: unique symbol

type Sensitive<Kind extends string> = string & { readonly [sensitive]?: Kind }

export type TorrentName = Sensitive<"torrentName">
export type TorrentHash = Sensitive<"hash">
export type TrackerAddress = Sensitive<"tracker">
export type TrackerMessage = Sensitive<"trackerMessage">
export type SavePath = Sensitive<"savePath">
export type FilePath = Sensitive<"filePath">
export type TorrentCategory = Sensitive<"category">
export type TorrentTag = Sensitive<"tag">
export type TorrentTags = Sensitive<"tags">
export type TorrentComment = Sensitive<"comment">
export type TorrentCreatedBy = Sensitive<"createdBy">
export type PeerAddress = Sensitive<"peerAddress">
export type FailureReason = Sensitive<"reason">
