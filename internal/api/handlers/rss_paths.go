// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"cmp"
	"encoding/json/v2"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/secrets"
)

type rssNoMatchError string

func (e rssNoMatchError) Error() string {
	return string(e)
}

type rssNames struct {
	path, parent, dest, articleID, feedURL *string
}

type rssRestorer struct {
	audience secrets.Audience
	sent     func(string) string
	load     func() (qbt.RSSItems, error)
}

func (rr rssRestorer) standIn(sent string) string {
	if rr.sent == nil {
		return sent
	}
	return rr.sent(sent)
}

func (h *RSSHandler) restoreRSSNames(w http.ResponseWriter, r *http.Request, instanceID int, names rssNames) bool {
	ctx := r.Context()
	sent := func(text string) string { return middleware.SentStandIn(r, text) }
	withArticles := names.articleID != nil && secrets.IsStandIn(sent(*names.articleID))
	restorer := rssRestorer{audience: middleware.AudienceOf(r), sent: sent, load: sync.OnceValues(func() (qbt.RSSItems, error) {
		return h.syncManager.GetRSSItems(ctx, instanceID, withArticles)
	})}
	return respondRSSRestore(w, restorer.restore(names), instanceID)
}

func respondRSSRestore(w http.ResponseWriter, err error, instanceID int) bool {
	if err == nil {
		return true
	}
	if noMatch, ok := errors.AsType[rssNoMatchError](err); ok {
		RespondError(w, http.StatusBadRequest, noMatch.Error())
		return false
	}
	if !respondIfInstanceDisabled(w, err, instanceID, "GetRSSItems") {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("failed to get RSS items for a request")
		RespondError(w, http.StatusInternalServerError, "Failed to get RSS items")
	}
	return false
}

func rssRestoreError(err error, subject, candidates string) error {
	switch {
	case errors.Is(err, secrets.ErrNoMatch):
		return rssNoMatchError(subject + " matches no " + candidates)
	case errors.Is(err, secrets.ErrAmbiguous):
		return rssNoMatchError(subject + " matches more than one " + candidates)
	}
	return err
}

func (rr rssRestorer) restore(n rssNames) error {
	var source string
	if err := rr.restorePath(n.path, false); err != nil {
		return err
	}
	if n.path != nil {
		source = *n.path
	}
	if err := rr.restorePath(n.parent, true); err != nil {
		return err
	}
	if err := rr.restoreDest(source, n.dest); err != nil {
		return err
	}
	if err := rr.restoreFeedURL(n.feedURL); err != nil {
		return err
	}
	if n.articleID != nil {
		return rr.restoreArticleID(source, n.articleID)
	}
	return nil
}

func (rr rssRestorer) restoreFeedURL(feedURL *string) error {
	if feedURL == nil {
		return nil
	}
	restored, err := secrets.Restore(rr.audience, secrets.TrackerPasskey, rr.standIn(*feedURL), func() ([]string, error) {
		items, err := rr.load()
		if err != nil {
			return nil, err
		}
		return rssFeedURLs(items, nil)
	})
	if err != nil {
		return rssRestoreError(err, "The RSS feed URL "+*feedURL, "RSS feed")
	}
	*feedURL = restored
	return nil
}

func (rr rssRestorer) restorePath(path *string, keepLast bool) error {
	if path == nil {
		return nil
	}
	parts := strings.Split(*path, `\`)
	resolve := parts
	if keepLast {
		resolve = parts[:len(parts)-1]
	}
	for i, part := range resolve {
		name, err := secrets.Restore(rr.audience, secrets.TrackerPasskey, rr.standIn(part), func() ([]string, error) {
			level, err := rr.level(parts[:i])
			if err != nil {
				return nil, err
			}
			return slices.Collect(maps.Keys(level)), nil
		})
		if err != nil {
			return rssRestoreError(err, "The RSS path part "+part, "RSS feed or folder")
		}
		parts[i] = name
	}
	*path = strings.Join(parts, `\`)
	return nil
}

func (rr rssRestorer) level(names []string) (qbt.RSSItems, error) {
	level, err := rr.load()
	if err != nil {
		return nil, err
	}
	for _, name := range names {
		level = rssChildren(level[name])
	}
	return level, nil
}

func rssChildren(item []byte) qbt.RSSItems {
	var children qbt.RSSItems
	if json.Unmarshal(item, &children) != nil {
		return nil
	}
	return children
}

func (rr rssRestorer) restoreDest(source string, dest *string) error {
	if dest == nil {
		return nil
	}
	if err := rr.restorePath(dest, true); err != nil {
		return err
	}
	parent, last, found := strings.CutLast(*dest, `\`)
	if !found {
		parent, last = "", *dest
	}
	_, name, _ := strings.CutLast(`\`+source, `\`)
	restored, err := secrets.Restore(rr.audience, secrets.TrackerPasskey, rr.standIn(last), func() ([]string, error) {
		return []string{name}, nil
	})
	switch {
	case err != nil:
		return rssNoMatchError("The RSS destination name " + last + " is not the name of the moved item")
	case found:
		*dest = parent + `\` + restored
	default:
		*dest = restored
	}
	return nil
}

func (rr rssRestorer) restoreArticleID(path string, id *string) error {
	restored, err := secrets.Restore(rr.audience, secrets.TrackerPasskey, rr.standIn(*id), func() ([]string, error) {
		parts := strings.Split(path, `\`)
		level, err := rr.level(parts[:len(parts)-1])
		if err != nil {
			return nil, err
		}
		return rssArticleIDs(level[parts[len(parts)-1]]), nil
	})
	if err != nil {
		return rssRestoreError(err, "The RSS article ID "+*id, "article of the feed")
	}
	*id = restored
	return nil
}

func rssArticleIDs(feed []byte) []string {
	var parsed struct {
		Articles []struct {
			ID string `json:"id"`
		} `json:"articles"`
	}
	if feed == nil || json.Unmarshal(feed, &parsed) != nil {
		return nil
	}
	ids := make([]string, len(parsed.Articles))
	for i, article := range parsed.Articles {
		ids[i] = article.ID
	}
	return ids
}

func logRSSPaths(event *zerolog.Event, err error, fields ...string) *zerolog.Event {
	var names []string
	for pair := range slices.Chunk(fields, 2) {
		for name := range strings.SplitSeq(pair[1], `\`) {
			if secrets.HoldsLink(name) {
				names = append(names, name)
			}
		}
	}
	slices.SortFunc(names, func(a, b string) int { return cmp.Compare(len(b), len(a)) })
	hide := func(text string) string {
		for _, name := range names {
			text = strings.ReplaceAll(text, name, secrets.StandIn(name))
		}
		return text
	}
	event = event.Str(zerolog.ErrorFieldName, hide(err.Error()))
	for pair := range slices.Chunk(fields, 2) {
		event = event.Str(pair[0], hide(pair[1]))
	}
	return event
}

func logRSSFeedURL(event *zerolog.Event, err error, feedURL string) *zerolog.Event {
	hidden := secrets.StandIn(feedURL)
	return event.Str(zerolog.ErrorFieldName, strings.ReplaceAll(err.Error(), feedURL, hidden)).Str("url", hidden)
}
