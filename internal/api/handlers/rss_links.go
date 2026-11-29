// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net/http"
	"slices"
	"sync"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/secrets"
)

func (h *RSSHandler) restoreRSSRuleFeeds(w http.ResponseWriter, r *http.Request, instanceID int, req *SetRuleRequest) bool {
	ctx := r.Context()
	audience := middleware.AudienceOf(r)
	saved := sync.OnceValues(func() ([]string, error) {
		return h.rssRuleFeedURLs(ctx, instanceID, req.Name)
	})
	for i, feed := range req.Rule.AffectedFeeds {
		restored, err := secrets.Restore(audience, secrets.TrackerPasskey, feed, saved)
		if err != nil {
			return respondRSSRestore(w, rssRestoreError(err, "The rule feed "+feed, "RSS feed"), instanceID)
		}
		req.Rule.AffectedFeeds[i] = restored
	}
	return true
}

func (h *RSSHandler) rssRuleFeedURLs(ctx context.Context, instanceID int, ruleName string) ([]string, error) {
	items, err := h.syncManager.GetRSSItems(ctx, instanceID, false)
	if err != nil {
		return nil, err
	}
	rules, err := h.syncManager.GetRSSRules(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	return rssFeedURLs(items, rules[ruleName].AffectedFeeds)
}

func rssFeedURLs(items qbt.RSSItems, extra []string) ([]string, error) {
	feeds, err := items.ParseFeeds()
	if err != nil {
		return nil, err
	}
	urls := slices.Clone(extra)
	for _, feed := range feeds {
		urls = append(urls, feed.URL)
	}
	return urls, nil
}
