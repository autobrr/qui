// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import "strings"

type PartialPoolReasonKind uint8

const (
	PartialPoolReasonNone PartialPoolReasonKind = iota
	PartialPoolReasonRecheckPending
	PartialPoolReasonRecheckRequested
	PartialPoolReasonRecheckObserved
	PartialPoolReasonSharingPause
	PartialPoolReasonLimitPause
	PartialPoolReasonModePause
	PartialPoolReasonSafetyPause
	PartialPoolReasonResumeAttemptsUsedUp
	PartialPoolReasonSavePathChanged
	PartialPoolReasonFileSelectionChanged
	PartialPoolReasonLinkAccessLost
	PartialPoolReasonOther
)

const (
	savedPartialPoolRecheckPending       = "partial pool recheck pending"
	savedPartialPoolRecheckRequested     = "partial pool recheck requested"
	savedPartialPoolRecheckObserved      = "partial pool recheck observed"
	savedPartialPoolSharingPause         = "partial pool propagation pause pending"
	savedPartialPoolLimitPause           = "partial pool budget pause pending"
	savedPartialPoolModePause            = "partial pool mode pause pending"
	savedPartialPoolSafetyPause          = "partial pool safety pause pending"
	savedPartialPoolResumeAttemptsUsedUp = "partial pool resume attempts exhausted"
	savedPartialPoolSavePathChanged      = "qBittorrent save path no longer matches admitted root"
	savedPartialPoolFileSelectionChanged = "qBittorrent files or priorities no longer match admission"
	savedPartialPoolLinkAccessLost       = "link mode or local filesystem access was disabled"
)

type PartialPoolReason struct {
	kind PartialPoolReasonKind
	text string
}

func PartialPoolReasonOf(kind PartialPoolReasonKind) PartialPoolReason {
	return PartialPoolReasonFromText(kind.savedText())
}

func PartialPoolReasonFromText(text string) PartialPoolReason {
	return PartialPoolReason{kind: partialPoolReasonKindOf(text), text: text}
}

func PartialPoolResumeAttemptsUsedUp(err error) PartialPoolReason {
	return PartialPoolReasonFromText(savedPartialPoolResumeAttemptsUsedUp + ": " + err.Error())
}

func partialPoolReasonKindOf(text string) PartialPoolReasonKind {
	switch text {
	case "":
		return PartialPoolReasonNone
	case savedPartialPoolRecheckPending:
		return PartialPoolReasonRecheckPending
	case savedPartialPoolRecheckRequested:
		return PartialPoolReasonRecheckRequested
	case savedPartialPoolRecheckObserved:
		return PartialPoolReasonRecheckObserved
	case savedPartialPoolSharingPause:
		return PartialPoolReasonSharingPause
	case savedPartialPoolLimitPause:
		return PartialPoolReasonLimitPause
	case savedPartialPoolModePause:
		return PartialPoolReasonModePause
	case savedPartialPoolSafetyPause:
		return PartialPoolReasonSafetyPause
	case savedPartialPoolSavePathChanged:
		return PartialPoolReasonSavePathChanged
	case savedPartialPoolFileSelectionChanged:
		return PartialPoolReasonFileSelectionChanged
	case savedPartialPoolLinkAccessLost:
		return PartialPoolReasonLinkAccessLost
	}
	if strings.HasPrefix(text, savedPartialPoolResumeAttemptsUsedUp) {
		return PartialPoolReasonResumeAttemptsUsedUp
	}
	return PartialPoolReasonOther
}

func (kind PartialPoolReasonKind) savedText() string {
	switch kind {
	case PartialPoolReasonRecheckPending:
		return savedPartialPoolRecheckPending
	case PartialPoolReasonRecheckRequested:
		return savedPartialPoolRecheckRequested
	case PartialPoolReasonRecheckObserved:
		return savedPartialPoolRecheckObserved
	case PartialPoolReasonSharingPause:
		return savedPartialPoolSharingPause
	case PartialPoolReasonLimitPause:
		return savedPartialPoolLimitPause
	case PartialPoolReasonModePause:
		return savedPartialPoolModePause
	case PartialPoolReasonSafetyPause:
		return savedPartialPoolSafetyPause
	case PartialPoolReasonResumeAttemptsUsedUp:
		return savedPartialPoolResumeAttemptsUsedUp
	case PartialPoolReasonSavePathChanged:
		return savedPartialPoolSavePathChanged
	case PartialPoolReasonFileSelectionChanged:
		return savedPartialPoolFileSelectionChanged
	case PartialPoolReasonLinkAccessLost:
		return savedPartialPoolLinkAccessLost
	case PartialPoolReasonNone, PartialPoolReasonOther:
	}
	return ""
}

func (r PartialPoolReason) Kind() PartialPoolReasonKind {
	return r.kind
}

func (r PartialPoolReason) Trimmed() PartialPoolReason {
	return PartialPoolReasonFromText(strings.TrimSpace(r.text))
}

func (r PartialPoolReason) AdmissionChanged() bool {
	return r.kind == PartialPoolReasonSavePathChanged || r.kind == PartialPoolReasonFileSelectionChanged
}

func (r PartialPoolReason) LogText() string {
	switch r.kind {
	case PartialPoolReasonRecheckPending:
		return "partial pool recheck pending"
	case PartialPoolReasonRecheckRequested:
		return "partial pool recheck requested"
	case PartialPoolReasonRecheckObserved:
		return "partial pool recheck observed"
	case PartialPoolReasonSharingPause:
		return "partial pool propagation pause pending"
	case PartialPoolReasonLimitPause:
		return "partial pool budget pause pending"
	case PartialPoolReasonModePause:
		return "partial pool mode pause pending"
	case PartialPoolReasonSafetyPause:
		return "partial pool safety pause pending"
	case PartialPoolReasonResumeAttemptsUsedUp:
		return "partial pool resume attempts exhausted" + strings.TrimPrefix(r.text, savedPartialPoolResumeAttemptsUsedUp)
	case PartialPoolReasonSavePathChanged:
		return "qBittorrent save path no longer matches admitted root"
	case PartialPoolReasonFileSelectionChanged:
		return "qBittorrent files or priorities no longer match admission"
	case PartialPoolReasonLinkAccessLost:
		return "link mode or local filesystem access was disabled"
	case PartialPoolReasonNone, PartialPoolReasonOther:
	}
	return r.text
}
