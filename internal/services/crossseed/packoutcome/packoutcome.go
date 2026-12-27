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

type Client int

const (
	ClientFine Client = iota
	ClientFailed
)

type Outcome struct {
	code     string
	run      RunStatus
	reason   runresult.Reason
	cooldown Cooldown
	client   Client
}

func declare(code string, run RunStatus, reason runresult.Reason, cooldown Cooldown, client Client) Outcome {
	return Outcome{code: code, run: run, reason: reason, cooldown: cooldown, client: client}
}

var (
	Applied                   = declare("applied", RunApplied, runresult.Added, NoCooldown, ClientFine)
	Disabled                  = declare("disabled", RunFailed, runresult.Error, NoCooldown, ClientFine)
	InvalidPayload            = declare("invalid_payload", RunFailed, runresult.Error, NoCooldown, ClientFine)
	NotSeasonPack             = declare("not_season_pack", RunFailed, runresult.Error, NoCooldown, ClientFine)
	UnreadableTorrent         = declare("invalid_torrent", RunFailed, runresult.Error, NoCooldown, ClientFine)
	NoPlayableEpisodes        = declare("invalid_torrent", RunFailed, runresult.Error, TorrentHeldForGood, ClientFine)
	NoEligibleInstance        = declare("no_eligible_instances", RunFailed, runresult.Error, NoCooldown, ClientFine)
	LinkFailed                = declare("link_failed", RunFailed, runresult.Error, NoCooldown, ClientFine)
	CrossSeedUnavailable      = declare("crossseed_instance_unavailable", RunFailed, runresult.CrossSeedUnavailable, NoCooldown, ClientFailed)
	CrossSeedCannotSee        = declare("crossseed_instance_cannot_see_data", RunFailed, runresult.CrossSeedCannotSee, NoCooldown, ClientFine)
	AlreadyExists             = declare("already_exists", RunSkipped, runresult.Exists, TorrentCooldown, ClientFine)
	ExistingCheckFailed       = declare("existing_check_failed", RunFailed, runresult.Error, NoCooldown, ClientFailed)
	BlocklistCheckFailed      = declare("blocklist_check_failed", RunFailed, runresult.Error, NoCooldown, ClientFine)
	Blocked                   = declare("blocked", RunSkipped, runresult.Blocked, NoCooldown, ClientFine)
	CoverageCheckFailed       = declare("coverage_check_failed", RunFailed, runresult.Error, NoCooldown, ClientFailed)
	TooFewUsableEpisodes      = declare("drifted", RunFailed, runresult.BelowThreshold, ReleaseCooldown, ClientFine)
	LayoutMismatch            = declare("layout_mismatch", RunFailed, runresult.Error, TorrentCooldown, ClientFine)
	NeedsRecheck              = declare("skipped_recheck", RunSkipped, runresult.SkippedRecheck, SkipRecheckHold, ClientFine)
	NeedsRecheckFixTag        = declare("skipped_recheck_fix_tag", RunSkipped, runresult.SkippedRecheckFixTag, SkipRecheckHold, ClientFine)
	AddRefused                = declare("add_failed", RunFailed, runresult.Error, NoCooldown, ClientFailed)
	ManualNoEpisodeFiles      = declare("no_episode_files", RunFailed, runresult.Error, NoCooldown, ClientFine)
	ManualNoFilesystemAccess  = declare("no_filesystem_access", RunFailed, runresult.Error, NoCooldown, ClientFine)
	ManualNoLinkMode          = declare("no_link_mode", RunFailed, runresult.Error, NoCooldown, ClientFine)
	ManualNoBaseDirectory     = declare("no_base_directory", RunFailed, runresult.Error, NoCooldown, ClientFine)
	ManualUnsafePieceBoundary = declare("unsafe_piece_boundary", RunFailed, runresult.Error, NoCooldown, ClientFine)
)

func (o Outcome) Code() string { return o.code }

func (o Outcome) RunStatus() RunStatus { return o.run }

func (o Outcome) Reason() runresult.Reason { return o.reason }

func (o Outcome) Cooldown() Cooldown { return o.cooldown }

func (o Outcome) ClientFailed() bool { return o.client == ClientFailed }

func (o Outcome) Applied() bool { return o == Applied }
