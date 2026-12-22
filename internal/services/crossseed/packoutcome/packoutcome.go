// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package packoutcome

import "github.com/autobrr/qui/internal/services/crossseed/runresult"

type RunStatus string

const (
	RunApplied RunStatus = "applied"
	RunSkipped RunStatus = "skipped"
	RunFailed  RunStatus = "failed"
)

type Cooldown int

const (
	NoCooldown Cooldown = iota
	ReleaseCooldown
	TorrentCooldown
	TorrentHeldForGood
	SkipRecheckHold
)

type Outcome struct {
	code     string
	run      RunStatus
	reason   runresult.Reason
	cooldown Cooldown
}

func declare(code string, run RunStatus, reason runresult.Reason, cooldown Cooldown) Outcome {
	return Outcome{code: code, run: run, reason: reason, cooldown: cooldown}
}

var (
	Applied                   = declare("applied", RunApplied, runresult.Added, NoCooldown)
	Disabled                  = declare("disabled", RunFailed, runresult.Error, NoCooldown)
	InvalidPayload            = declare("invalid_payload", RunFailed, runresult.Error, NoCooldown)
	NotSeasonPack             = declare("not_season_pack", RunFailed, runresult.Error, NoCooldown)
	UnreadableTorrent         = declare("invalid_torrent", RunFailed, runresult.Error, NoCooldown)
	NoPlayableEpisodes        = declare("invalid_torrent", RunFailed, runresult.Error, TorrentHeldForGood)
	NoEligibleInstance        = declare("no_eligible_instances", RunFailed, runresult.Error, NoCooldown)
	LinkFailed                = declare("link_failed", RunFailed, runresult.Error, NoCooldown)
	CrossSeedUnavailable      = declare("crossseed_instance_unavailable", RunFailed, runresult.CrossSeedUnavailable, NoCooldown)
	CrossSeedCannotSee        = declare("crossseed_instance_cannot_see_data", RunFailed, runresult.CrossSeedCannotSee, NoCooldown)
	AlreadyExists             = declare("already_exists", RunSkipped, runresult.Exists, TorrentCooldown)
	ExistingCheckFailed       = declare("existing_check_failed", RunFailed, runresult.Error, NoCooldown)
	BlocklistCheckFailed      = declare("blocklist_check_failed", RunFailed, runresult.Error, NoCooldown)
	Blocked                   = declare("blocked", RunSkipped, runresult.Blocked, NoCooldown)
	CoverageCheckFailed       = declare("coverage_check_failed", RunFailed, runresult.Error, NoCooldown)
	TooFewUsableEpisodes      = declare("drifted", RunFailed, runresult.BelowThreshold, ReleaseCooldown)
	LayoutMismatch            = declare("layout_mismatch", RunFailed, runresult.Error, TorrentCooldown)
	NeedsRecheck              = declare("skipped_recheck", RunSkipped, runresult.SkippedRecheck, SkipRecheckHold)
	NeedsRecheckFixTag        = declare("skipped_recheck_fix_tag", RunSkipped, runresult.SkippedRecheckFixTag, SkipRecheckHold)
	AddRefused                = declare("add_failed", RunFailed, runresult.Error, NoCooldown)
	ManualNoEpisodeFiles      = declare("no_episode_files", RunFailed, runresult.Error, NoCooldown)
	ManualNoFilesystemAccess  = declare("no_filesystem_access", RunFailed, runresult.Error, NoCooldown)
	ManualNoLinkMode          = declare("no_link_mode", RunFailed, runresult.Error, NoCooldown)
	ManualNoBaseDirectory     = declare("no_base_directory", RunFailed, runresult.Error, NoCooldown)
	ManualUnsafePieceBoundary = declare("unsafe_piece_boundary", RunFailed, runresult.Error, NoCooldown)
)

func (o Outcome) Code() string { return o.code }

func (o Outcome) RunStatus() RunStatus { return o.run }

func (o Outcome) Reason() runresult.Reason { return o.reason }

func (o Outcome) Cooldown() Cooldown { return o.cooldown }

func (o Outcome) Applied() bool { return o == Applied }
