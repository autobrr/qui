// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runresult

type Class string

const (
	ClassAdded    Class = "added"
	ClassExists   Class = "exists"
	ClassSkipped  Class = "skipped"
	ClassStranded Class = "stranded"
	ClassFailed   Class = "failed"
)

type Reason struct {
	code   string
	class  Class
	stored string
	raw    string
}

const Unknown = "unknown"

var known = map[string]Reason{}

func declare(code string, class Class) Reason {
	return declareStored(code, code, class)
}

func declareStored(code, stored string, class Class) Reason {
	r := Reason{code: code, class: class, stored: stored}
	for _, name := range []string{code, stored} {
		if prior, taken := known[name]; (taken && prior != r) || name == Unknown {
			panic("runresult: reason code declared twice: " + name)
		}
		known[name] = r
	}
	return r
}

var (
	Added         = declare("added", ClassAdded)
	AddedHardlink = declare("added_hardlink", ClassAdded)
	AddedReflink  = declare("added_reflink", ClassAdded)

	Exists = declare("exists", ClassExists)

	NoMatch              = declare("no_match", ClassSkipped)
	Rejected             = declare("rejected", ClassSkipped)
	Blocked              = declare("blocked", ClassSkipped)
	RequiresLinkMode     = declare("requires_hardlink_reflink", ClassSkipped)
	BelowThreshold       = declare("below_threshold", ClassSkipped)
	SkippedRecheck       = declare("skipped_recheck", ClassSkipped)
	SkippedRecheckFixTag = declare("skipped_recheck_fix_tag", ClassSkipped)
	UnsafePieces         = declare("skipped_unsafe_pieces", ClassSkipped)
	ContentMismatch      = declare("content_mismatch", ClassSkipped)
	PathConflict         = declare("path_conflict", ClassSkipped)
	SeasonPackCooldown   = declareStored("season_pack_cooldown", "skipped", ClassSkipped)
	WouldAdd             = declareStored("would_add", "dry-run", ClassSkipped)
	NoInstance           = declareStored("no_instance", "no_result", ClassSkipped)
	SearchTimedOut       = declare("search_timed_out", ClassSkipped)
	NoSite               = declare("no_site", ClassSkipped)
	SourceRefused        = declare("source_refused", ClassSkipped)

	AlignmentFailed              = declare("alignment_failed", ClassStranded)
	PauseFailed                  = declare("pause_failed", ClassStranded)
	PartialPoolRegistrationError = declare("partial_pool_registration_error", ClassStranded)

	Error                = declare("error", ClassFailed)
	NoSavePath           = declare("no_save_path", ClassFailed)
	InvalidContentPath   = declare("invalid_content_path", ClassFailed)
	HardlinkError        = declare("hardlink_error", ClassFailed)
	ReflinkError         = declare("reflink_error", ClassFailed)
	SizeMismatch         = declare("size_mismatch", ClassFailed)
	CrossSeedUnavailable = declare("crossseed_instance_unavailable", ClassFailed)
	CrossSeedCannotSee   = declare("crossseed_instance_cannot_see_data", ClassFailed)
	LookupFailed         = declare("lookup_failed", ClassFailed)
	DownloadFailed       = declare("download_failed", ClassFailed)
	RequestFailed        = declare("request_failed", ClassFailed)
	SearchFailed         = declare("search_failed", ClassFailed)
	Canceled             = declare("canceled", ClassFailed)
)

func Parse(code string) Reason {
	if r, ok := known[code]; ok {
		return r
	}
	return Reason{raw: code}
}

func (r Reason) Code() string {
	if r.code == "" {
		return Unknown
	}
	return r.code
}

func (r Reason) Class() Class {
	if r.code == "" {
		return ClassFailed
	}
	return r.class
}

func (r Reason) String() string {
	if r.code == "" {
		return r.raw
	}
	return r.stored
}

func (r Reason) MarshalText() ([]byte, error) {
	return []byte(r.String()), nil
}

func (r *Reason) UnmarshalText(text []byte) error {
	*r = Parse(string(text))
	return nil
}
