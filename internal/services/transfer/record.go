// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"encoding/json/v2"
	"errors"
	"slices"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/infohash"
)

type Kind string

const (
	KindTransfer Kind = "transfer"
	KindExport   Kind = "export"
)

type State string

const (
	StateWaiting   State = "waiting"
	StateCopying   State = "copying"
	StateChecking  State = "checking"
	StateFinishing State = "finishing"
	StateDone      State = "done"
	StateFailed    State = "failed"
	StateCancelled State = "cancelled"
)

type Way string

const (
	WaySFTP       Way = "sftp"
	WayLocal      Way = "local"
	WayNone       Way = "none"
	WayBitTorrent Way = "bittorrent"
)

var ForcedWays = map[string]Way{"": "", "auto": "", "copy": WaySFTP, "bittorrent": WayBitTorrent}

type StartedBy string

const (
	StartedByRule StartedBy = "rule"
	StartedByUser StartedBy = "user"
)

type FlushState string

const (
	FlushUnknown     FlushState = ""
	FlushConfirmed   FlushState = "confirmed"
	FlushUnconfirmed FlushState = "unconfirmed"
)

type FailureClass string

const (
	FailureTemporary FailureClass = "temporary"
	FailurePermanent FailureClass = "permanent"
)

type After string

const (
	AfterRemoveWithFiles After = "removeWithFiles"
	AfterKeepFiles       After = "keepFiles"
	AfterKeepSeeding     After = "keepSeeding"
	AfterKeepStopped     After = "keepStopped"
)

var Afters = []After{AfterRemoveWithFiles, AfterKeepFiles, AfterKeepSeeding, AfterKeepStopped}

type Record struct {
	ID               int64
	Kind             Kind
	Way              Way
	State            State
	StartedBy        StartedBy
	RuleID           *int
	SourceInstanceID int
	TargetInstanceID int
	SourceEndpoint   fsops.Endpoint
	TargetEndpoint   fsops.Endpoint
	Options          Options
	Steps            []Step
	Log              []LogLine
	Members          []Member
	FlushState       FlushState
	ReservedBytes    int64
	Size             int64
	RetryAt          time.Time
	FailureClass     FailureClass
	FailureReason    string
	CreatedAt        time.Time
	FinishedAt       time.Time
}

type Options struct {
	After          After    `json:"after"`
	LeaveStopped   bool     `json:"leaveStopped"`
	ForcedWay      Way      `json:"forcedWay"`
	Paused         bool     `json:"paused"`
	SkipChecking   *bool    `json:"skipChecking"`
	Choices        *Choices `json:"choices,omitzero"`
	LeftEntry      bool     `json:"leftEntry,omitzero"`
	LeavesLinked   []string `json:"leavesLinked,omitzero"`
	FolderOfOldest bool     `json:"folderOfOldest,omitzero"`
}

type Choices struct {
	Placement       PlacementRequest `json:"placement"`
	LeaveCrossSeeds bool             `json:"leaveCrossSeeds,omitzero"`
	Allowed         Allowed          `json:"allowed,omitzero"`
}

type Allowed struct {
	set *infohash.Set
}

func Only(hashes ...infohash.Hash) Allowed { return Allowed{set: infohash.NewSet(hashes...)} }

func (a Allowed) IsZero() bool { return a.set == nil }

func (a Allowed) takes(hash infohash.Hash) bool { return a.set == nil || a.set.Has(hash) }

func (a Allowed) MarshalJSON() ([]byte, error) {
	return json.Marshal(a.set.Strings())
}

func (a *Allowed) UnmarshalJSON(data []byte) error {
	var hashes []string
	if err := json.Unmarshal(data, &hashes); err != nil {
		return err
	}
	*a = Only(infohash.ParseAll(hashes)...)
	return nil
}

func (c *Choices) allowedFor(picked infohash.Hash) Allowed {
	switch {
	case !c.LeaveCrossSeeds:
		return Allowed{}
	case c.Allowed.IsZero():
		return Only(picked)
	}
	return c.Allowed
}

type PlacementRequest struct {
	SavePath       Part
	Category       Part
	Tags           []string
	TagsFromSource bool
}

type Part struct {
	fromSource bool
	value      string
}

func FromSource() Part { return Part{fromSource: true} }

func Given(value string) Part { return Part{value: value} }

var (
	ErrCategoryTwice = errors.New("categoryFromSource and category cannot both be set")
	ErrSavePathTwice = errors.New("savePathFromSource and savePath cannot both be set")
)

func ParseCategory(category string, fromSource bool) (Part, error) {
	return parsePart(category, fromSource, ErrCategoryTwice)
}

func ParseSavePath(savePath string, fromSource bool) (Part, error) {
	return parsePart(savePath, fromSource, ErrSavePathTwice)
}

func parsePart(value string, fromSource bool, twice error) (Part, error) {
	switch {
	case fromSource && value != "":
		return Part{}, twice
	case fromSource:
		return FromSource(), nil
	}
	return Given(value), nil
}

func (p Part) IsFromSource() bool { return p.fromSource }

func (p Part) Value() string { return p.value }

func (p Part) on(source string) string {
	if p.fromSource {
		return source
	}
	return p.value
}

func leavesFolder(category string) bool {
	return slices.ContainsFunc(strings.FieldsFunc(category, func(r rune) bool { return r == '/' || r == '\\' }), func(part string) bool {
		return strings.Trim(part, ". ") == ""
	})
}

type requestJSON struct {
	SavePath           string   `json:"savePath,omitempty"`
	SavePathFromSource bool     `json:"savePathFromSource,omitzero"`
	Category           string   `json:"category,omitempty"`
	CategoryFromSource bool     `json:"categoryFromSource,omitzero"`
	Tags               []string `json:"tags,omitempty"`
	TagsFromSource     bool     `json:"tagsFromSource,omitzero"`
}

func (p PlacementRequest) MarshalJSON() ([]byte, error) {
	return json.Marshal(requestJSON{SavePath: p.SavePath.value, SavePathFromSource: p.SavePath.fromSource, Category: p.Category.value,
		CategoryFromSource: p.Category.fromSource, Tags: p.Tags, TagsFromSource: p.TagsFromSource})
}

func (p *PlacementRequest) UnmarshalJSON(data []byte) error {
	var stored requestJSON
	if err := json.Unmarshal(data, &stored); err != nil {
		return err
	}
	savePath, err := ParseSavePath(stored.SavePath, stored.SavePathFromSource)
	if err != nil {
		return err
	}
	category, err := ParseCategory(stored.Category, stored.CategoryFromSource)
	if err != nil {
		return err
	}
	*p = PlacementRequest{SavePath: savePath, Category: category, Tags: stored.Tags, TagsFromSource: stored.TagsFromSource}
	return nil
}

func (p PlacementRequest) categoryAndTagsOf(torrent *qbt.Torrent) (category string, tags []string) {
	category = p.Category.on(torrent.Category)
	if !p.TagsFromSource {
		return category, p.Tags
	}
	for tag := range strings.SplitSeq(torrent.Tags, ",") {
		if tag = strings.TrimSpace(tag); tag != "" && !slices.Contains(tags, tag) {
			tags = append(tags, tag)
		}
	}
	for _, tag := range p.Tags {
		if !slices.Contains(tags, tag) {
			tags = append(tags, tag)
		}
	}
	return category, tags
}

type Step struct {
	Name   string    `json:"name"`
	At     time.Time `json:"at"`
	Detail string    `json:"detail"`
}

type LogLine struct {
	At      time.Time `json:"at"`
	Message string    `json:"message"`
	Hint    *Hint     `json:"hint,omitzero"`
}

type HintKind string

const HintTCPAndUTP HintKind = "tcpAndUtp"

type Hint struct {
	Kind       HintKind `json:"kind"`
	InstanceID int      `json:"instanceId"`
}

type Member struct {
	Hash             infohash.Hash
	Name             string
	SourceSavePath   string
	TargetInstanceID int
	Placement        Placement
	ProvenPieces     []byte
}

type Placement struct {
	SavePath         string
	Category         string
	Tags             []string
	ContentLayout    string
	SavePathOfTarget bool
	AutoTMM          bool
	Endpoint         fsops.Endpoint
}

type OwnerKind string

const (
	OwnerTransfer OwnerKind = "transfer"
	OwnerShare    OwnerKind = "share"
)

const (
	TransferHelperTag = "qui-transfer"
	ShareHelperTag    = "qui-share"
)

type Helper struct {
	InstanceID int
	Hash       infohash.Hash
	Random     []byte
	Owner      OwnerKind
	OwnerID    int64
	CreatedAt  time.Time
}
