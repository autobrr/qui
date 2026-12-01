// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"fmt"
	"iter"
	"slices"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/services/trackericons"
	"github.com/autobrr/qui/pkg/infohash"
)

const trackerDetailChunkSize = 100

func (sm *SyncManager) GetTorrentTrackers(ctx context.Context, instanceID int, hash string) ([]qbt.TorrentTracker, error) {
	client, syncManager, err := sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		return nil, err
	}

	id, _ := infohash.Parse(hash)
	noteRead := sm.beginTrackersRead(instanceID, syncManager, id)
	trackers, err := client.api.GetTorrentTrackersCtx(ctx, hash)
	if err != nil {
		return nil, fmt.Errorf("failed to get torrent trackers: %w", err)
	}

	if trackers != nil {
		noteRead(trackers)
	}

	for _, tracker := range trackers {
		if host, ok := trackerIconHost(tracker.Url); ok {
			trackericons.QueueFetch(host, tracker.Url)
		}
	}

	return trackers, nil
}

func trackerIconHost(trackerURL string) (string, bool) {
	domain := ExtractDomainFromURL(trackerURL)
	return domain, domain != "" && domain != "Unknown"
}

func (sm *SyncManager) GetTorrentsWithTrackers(ctx context.Context, instanceID int, hashes []string) ([]qbt.Torrent, error) {
	client, owner, err := sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		return nil, err
	}

	index, at := NewHashIndex(owner.SnapshotUnchecked()), sm.healthNow()
	var torrents []qbt.Torrent
	for rows, err := range readTrackerRows(ctx, client, hashes) {
		if err != nil {
			return nil, fmt.Errorf("failed to get torrents with trackers: %w", err)
		}
		var seen []seenTrackers
		for i := range rows {
			hash, err := infohash.Parse(rows[i].Hash)
			if err != nil {
				continue
			}
			if torrent, ok := index.Torrent(hash); ok {
				seen = append(seen, seenTrackers{hash: torrent.Hash, flags: announceFlagsOf(torrent), trackers: rows[i].Trackers, at: at})
			}
		}
		sm.queueSeenTrackers(instanceID, seen)
		torrents = append(torrents, rows...)
	}
	return torrents, nil
}

func (sm *SyncManager) TrackerDetails(ctx context.Context, instanceID int, torrents []*qbt.Torrent) (TrackerLookup, error) {
	if len(torrents) == 0 {
		return nil, nil
	}

	client, _, err := sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		log.Debug().Err(err).Int("instanceID", instanceID).Msg("Skipping tracker hydration for automations")
		return nil, nil
	}

	if client.Supports(CapAnnounceFlags) {
		cache := sm.trackerDetailsFor(sm.automationTrackerDetails, instanceID)
		lookup, seen, err := sm.hydrateTrackerDetails(ctx, client, cache, torrents, nil)
		sm.queueSeenTrackers(instanceID, seen)
		if err != nil {
			return lookup, fmt.Errorf("fetch tracker details: %w", err)
		}
		return lookup, nil
	}

	return trackerDetailsFromManager(ctx, client, torrents), nil
}

var errNoWorkingTracker = errors.New("no working tracker")

func (sm *SyncManager) ReannounceUntilTrackerWorks(ctx context.Context, instanceID int, hash string, attempts int, interval time.Duration) error {
	for attempt := range attempts + 1 {
		wait := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			wait.Stop()
			return ctx.Err()
		case <-wait.C:
		}

		trackers, err := sm.GetTorrentTrackers(ctx, instanceID, hash)
		if err != nil {
			return err
		}
		if reannounceTrackerWorks(trackers) {
			return nil
		}
		if trackers == nil || attempt == attempts {
			continue
		}

		client, _, err := sm.getClientAndSyncManager(ctx, instanceID)
		if err != nil {
			return err
		}
		if err := client.api.ReAnnounceTorrentsCtx(ctx, []string{hash}); err != nil {
			return fmt.Errorf("failed to reannounce torrent: %w", err)
		}
	}
	return fmt.Errorf("%w after %d retries", errNoWorkingTracker, attempts)
}

func reannounceTrackerWorks(trackers []qbt.TorrentTracker) bool {
	for _, tracker := range trackers {
		if tracker.Status == qbt.TrackerStatusDisabled {
			continue
		}
		if hasLibraryUnregisteredWord(tracker.Message) {
			return false
		}
		if tracker.Status == qbt.TrackerStatusOK {
			return true
		}
	}
	return false
}

func hasLibraryUnregisteredWord(message string) bool {
	message = strings.ToLower(message)
	return slices.ContainsFunc([]string{"unregistered", "not registered", "not found", "not exist"}, func(word string) bool {
		return strings.Contains(message, word)
	})
}

func readTrackerRows(ctx context.Context, client *Client, hashes []string) iter.Seq2[[]qbt.Torrent, error] {
	return func(yield func([]qbt.Torrent, error) bool) {
		for chunk := range slices.Chunk(hashes, trackerDetailChunkSize) {
			rows, err := client.api.GetTorrentsCtx(ctx, qbt.TorrentFilterOptions{Hashes: chunk, IncludeTrackers: true})
			if !yield(rows, err) || err != nil {
				return
			}
		}
	}
}

func (c *Client) trackerDetails(ctx context.Context, torrents []qbt.Torrent) (TrackerLookup, error) {
	tm := c.trackerManager()
	if tm == nil {
		return nil, errors.New("tracker manager unavailable")
	}

	_, lookup := tm.HydrateTorrents(ctx, torrents)
	return lookup, nil
}

func (c *Client) refreshTrackers(ctx context.Context, torrents []*qbt.Torrent) (TrackerLookup, error) {
	tm := c.trackerManager()
	if tm == nil {
		return nil, errors.New("tracker manager unavailable")
	}
	_, lookup, err := tm.Refresh(ctx, trackerManagerInput(torrents))
	return lookup, err
}

func trackerManagerInput(torrents []*qbt.Torrent) []qbt.Torrent {
	input := make([]qbt.Torrent, len(torrents))
	for i, torrent := range torrents {
		input[i].Hash = torrent.Hash
		input[i].Trackers = torrent.Trackers
	}
	return input
}
