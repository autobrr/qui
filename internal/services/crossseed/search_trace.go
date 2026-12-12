// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"maps"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/redact"
)

const (
	searchIndexerStatusSearched   = "searched"
	searchIndexerStatusNotCovered = "not_covered"
	searchIndexerStatusError      = "error"
	searchIndexerStatusExcluded   = "excluded"
)

const maxTraceRejectedPerReason = 5

type SearchRejectedCandidate struct {
	Indexer   string `json:"indexer"`
	IndexerID int    `json:"indexerId"`
	Title     string `json:"title"`
	Size      int64  `json:"size"`
	Reason    string `json:"reason"`
}

type SearchIndexerOutcome struct {
	IndexerID  int                  `json:"indexerId"`
	Status     string               `json:"status"`
	Detail     string               `json:"detail,omitempty"`
	Wait       *jackett.IndexerWait `json:"wait,omitempty"`
	Candidates int                  `json:"candidates"`
}

type SearchDecisionTrace struct {
	SourceSize          int64                     `json:"sourceSize"`
	TolerancePercent    float64                   `json:"tolerancePercent"`
	TotalResults        int                       `json:"totalResults"`
	SizeFiltered        int                       `json:"sizeFiltered"`
	ReleaseFiltered     int                       `json:"releaseFiltered"`
	LateContentFiltered int                       `json:"lateContentFiltered"`
	DuplicateFiltered   int                       `json:"duplicateFiltered"`
	FinalMatches        int                       `json:"finalMatches"`
	RejectionCounts     map[string]int            `json:"rejectionCounts,omitempty"`
	RejectedCandidates  []SearchRejectedCandidate `json:"rejectedCandidates,omitempty"`
	Indexers            []SearchIndexerOutcome    `json:"indexers,omitempty"`
}

type searchTraceRejections struct {
	candidates []SearchRejectedCandidate
}

func (r *searchTraceRejections) add(res jackett.SearchResult, reason string, runningCount int) {
	if runningCount > maxTraceRejectedPerReason {
		return
	}
	r.candidates = append(r.candidates, SearchRejectedCandidate{
		Indexer:   res.Indexer,
		IndexerID: res.IndexerID,
		Title:     res.Title,
		Size:      res.Size,
		Reason:    reason,
	})
}

type searchIndexerError struct {
	detail string
	wait   *jackett.IndexerWait
}

type searchIndexerErrors struct {
	mu   sync.Mutex
	errs map[int]searchIndexerError
}

func (e *searchIndexerErrors) record(_ uint64, indexerID int, err error) {
	if err == nil || indexerID <= 0 {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.errs == nil {
		e.errs = make(map[int]searchIndexerError)
	}
	if _, ok := e.errs[indexerID]; !ok {
		e.errs[indexerID] = searchIndexerError{detail: redact.String(err.Error()), wait: jackett.WaitOf(err)}
	}
}

func (e *searchIndexerErrors) snapshot() map[int]searchIndexerError {
	e.mu.Lock()
	defer e.mu.Unlock()
	return maps.Clone(e.errs)
}

func buildSearchIndexerOutcomes(requested, covered []int, errs map[int]searchIndexerError, excluded map[int]string, candidates map[int]int) []SearchIndexerOutcome {
	if len(requested) == 0 && len(excluded) == 0 {
		return nil
	}

	requestedSet := make(map[int]struct{}, len(requested))
	outcomes := make([]SearchIndexerOutcome, 0, len(requested)+len(excluded))
	for _, id := range requested {
		requestedSet[id] = struct{}{}
		out := SearchIndexerOutcome{IndexerID: id, Candidates: candidates[id]}
		switch {
		case excluded[id] != "":
			out.Status = searchIndexerStatusExcluded
			out.Detail = excluded[id]
		case errs[id].detail != "":
			out.Status = searchIndexerStatusError
			out.Detail = errs[id].detail
			out.Wait = errs[id].wait
		case slices.Contains(covered, id):
			out.Status = searchIndexerStatusSearched
		default:
			out.Status = searchIndexerStatusNotCovered
		}
		outcomes = append(outcomes, out)
	}

	for id, reason := range excluded {
		if _, ok := requestedSet[id]; ok {
			continue
		}
		outcomes = append(outcomes, SearchIndexerOutcome{
			IndexerID: id,
			Status:    searchIndexerStatusExcluded,
			Detail:    reason,
		})
	}

	sort.Slice(outcomes, func(i, j int) bool { return outcomes[i].IndexerID < outcomes[j].IndexerID })
	return outcomes
}

func (scope searchScope) noSiteDetail() string {
	if scope.skipReason == noGazelleKeySkipReason {
		return scope.skipReason
	}
	var reasons []string
	if scope.skipReason != noEligibleIndexersSkipReason {
		reasons = append(reasons, scope.skipReason)
	}
	for _, lookup := range scope.gazelle {
		if lookup.Status != GazelleNotAsked || lookup.Reason == GazelleReasonNotSelected && !scope.facts.gazelleOnly {
			continue
		}
		reason := gazelleReasonText(lookup)
		if lookup.Reason == GazelleReasonSourceSite {
			reason = "source site"
		}
		reasons = append(reasons, lookup.ShortName+" ("+reason+")")
	}
	if len(reasons) == 0 {
		return scope.skipReason
	}
	return strings.Join(reasons, " · ")
}

func (resp *TorrentSearchResponse) noMatchDetail() string {
	var reasons []string
	for _, lookup := range resp.GazelleLookups {
		if lookup.Status == GazelleNoMatch && lookup.Detail != "" {
			reasons = append(reasons, lookup.ShortName+" ("+lookup.Detail+")")
		}
	}
	if trace := resp.DecisionTrace; trace != nil {
		reasons = append(reasons, trace.noMatchDetail(resp.Partial))
	}
	return strings.Join(reasons, " · ")
}

func (trace *SearchDecisionTrace) noMatchDetail(partial bool) string {
	var reasons []string
	for _, reason := range slices.Sorted(maps.Keys(trace.RejectionCounts)) {
		reasons = append(reasons, fmt.Sprintf("%s ×%d", reason, trace.RejectionCounts[reason]))
	}
	if trace.LateContentFiltered > 0 {
		reasons = append(reasons, fmt.Sprintf("%d excluded by content filters", trace.LateContentFiltered))
	}
	if trace.DuplicateFiltered > 0 {
		reasons = append(reasons, fmt.Sprintf("%d already in qBittorrent", trace.DuplicateFiltered))
	}
	if len(reasons) == 0 {
		reasons = append(reasons, "no results")
	}
	if partial || slices.ContainsFunc(trace.Indexers, func(i SearchIndexerOutcome) bool {
		return i.Status == searchIndexerStatusError || i.Status == searchIndexerStatusNotCovered
	}) {
		reasons = append(reasons, "incomplete search")
	}
	return "Torznab (" + strings.Join(reasons, ", ") + ")"
}
