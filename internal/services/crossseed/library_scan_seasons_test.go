// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type packsRig struct {
	*clientsRig
	packs    map[string]offer
	searched []string
	onSearch func()
}

func (p *packsRig) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if show, ok := strings.CutPrefix(r.URL.Path, "/dl/"); ok {
		_, _ = w.Write(p.packs[show].data)
		return
	}
	show := strings.Fields(r.URL.Query().Get("q"))[0]
	p.searched = append(p.searched, show)
	if p.onSearch != nil {
		p.onSearch()
	}
	w.Header().Set("Content-Type", "application/rss+xml")
	_, _ = fmt.Fprintf(w, `<rss version="2.0"><channel><title>Packs</title><item><title>%s</title><guid>%s</guid><size>%d</size>`+
		`<enclosure url="http://%s/dl/%s" type="application/x-bittorrent"/></item></channel></rss>`, packName(show), show, p.packs[show].size, r.Host, show)
}

func packName(show string) string { return show + ".S01.1080p.WEB-DL.H.264-KIRI" }

func newPacksRig(t *testing.T, names ...string) *packsRig {
	t.Helper()
	p := &packsRig{clientsRig: newClientsRig(t, names...), packs: map[string]offer{}}
	server := httptest.NewServer(p)
	t.Cleanup(server.Close)
	saved, err := p.store.GetSettings(t.Context())
	require.NoError(t, err)
	saved.GazelleEnabled = false
	saved.SeasonPackEnabled, saved.SeasonPackAutomationEnabled, saved.SeasonPackCoverageThreshold = true, true, 1
	_, err = p.store.UpsertSettings(t.Context(), saved)
	require.NoError(t, err)
	p.parts.Torznab = newJackettServiceWithIndexers([]*models.TorznabIndexer{{
		ID: 1, Name: "Packs", BaseURL: server.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5, Enabled: true,
		Capabilities: []string{"search", "tv-search", "tv-search-q", "tv-search-season"},
		Categories:   []models.TorznabIndexerCategory{{IndexerID: 1, CategoryID: 5000, CategoryName: "TV"}},
	}})
	t.Cleanup(p.parts.Torznab.Close)
	p.start(string(experimental.MultiInstanceLibraryScan))
	p.stopRunAtEnd(t)
	p.settings.GazelleSites, p.settings.IndexerIDs, p.settings.SkipIndividualEpisodes = nil, []int{1}, true
	p.settings.ScheduleMaxSearches = 1
	return p
}

func (p *packsRig) holdSeason(name, show string) {
	p.t.Helper()
	client, files := p.clients[name], map[string][]byte{}
	for i := range 4 {
		episode := fmt.Sprintf("%s.S01E%02d.1080p.WEB-DL.H.264-KIRI", show, i+1)
		data := bytes.Repeat([]byte{byte(i + 1)}, 64)
		files[episode+".mkv"] = data
		require.NoError(p.t, os.MkdirAll(filepath.Join(client.savePath, episode), 0o755))
		require.NoError(p.t, os.WriteFile(filepath.Join(client.savePath, episode, episode+".mkv"), data, 0o600))
		hash := client.Seed(buildMultiFileTorrent(p.t, episode, 64, map[string][]byte{episode + ".mkv": data}), client.savePath)
		client.Edit(hash, func(torrent *qbtstub.Torrent) {
			torrent.AddedOn = time.Now().Add(-time.Minute).Unix()
			torrent.CompletionOn = torrent.AddedOn
		})
	}
	pack := buildMultiFileTorrent(p.t, packName(show), 64, files)
	meta, err := ParseTorrentMetadataWithInfo(pack)
	require.NoError(p.t, err)
	p.packs[show] = offer{size: 256, data: pack, hash: meta.HashV1.String()}
}

func (p *packsRig) scan(names ...string) *scanEnd {
	p.t.Helper()
	p.searched = nil
	end := p.clientsRig.scan(names...)
	end.searched = p.searched
	return end
}

func (p *packsRig) hasPack(name, show string) bool { return p.clients[name].Has(p.packs[show].hash) }

func TestLibraryScanAvailability_ASeasonThatCannotBeAddedLeavesTheSearchToAnother(t *testing.T) {
	p := newPacksRig(t, "TV", "Shows", "Extra", "Seeds")
	p.route("TV", "Seeds")
	p.route("Extra", "Seeds")
	p.linkMode("Shows", true)
	p.holdSeason("TV", "Azure")
	p.holdSeason("Shows", "Brass")
	p.sync.reading = func(instanceID int) error {
		if instanceID != p.clients["Extra"].id {
			return nil
		}
		p.drop("Extra")
		return http.ErrHandlerTimeout
	}

	first := p.scan("TV", "Shows", "Extra")

	require.Equal(t, []string{"Brass"}, first.searched)
	require.True(t, p.hasPack("Shows", "Brass"))
	require.Equal(t, models.SearchSourceUnavailable, first.sources["TV"].State)
	require.Contains(t, first.message(), "TV was not searched because Extra is unavailable: ")

	p.sync.reading = nil
	p.up("Extra")
	require.Equal(t, []string{"Azure"}, p.scan("TV", "Shows", "Extra").searched)
	require.True(t, p.hasPack("Seeds", "Azure"))
}

func TestLibraryScanAvailability_ADropBetweenSearchAndSeasonPackAddAddsNothing(t *testing.T) {
	for _, tt := range []struct {
		down, reason, detail string
		unnoticed            bool
	}{
		{down: "TV", reason: "error", detail: "Failed to read TV: "},
		{down: "Seeds", reason: "crossseed_instance_unavailable", detail: "Cross-seed instance unavailable: Seeds: "},
		{down: "Extra", reason: "error", detail: "instance unavailable: Extra: ", unnoticed: true},
	} {
		t.Run(tt.down, func(t *testing.T) {
			p := newPacksRig(t, "TV", "Idle", "Extra", "Seeds")
			p.route("TV", "Seeds")
			p.route("Extra", "Seeds")
			p.holdSeason("TV", "Azure")
			p.onSearch = func() {
				if !tt.unnoticed {
					p.drop(tt.down)
					return
				}
				p.clients[tt.down].Seed(p.packs["Azure"].data, p.clients[tt.down].savePath)
				p.down(tt.down)
			}

			end := p.scan("TV", "Idle")

			require.Equal(t, []string{"Azure"}, end.searched)
			require.False(t, p.hasPack("Seeds", "Azure"))
			require.Equal(t, models.SearchSourceInterrupted, end.sources["TV"].State)
			require.Contains(t, end.message(), "TV was interrupted")
			page, err := p.svc.SearchRunResults(t.Context(), end.run.ID, runhistory.Query{Limit: runhistory.MaxPageLimit})
			require.NoError(t, err)
			require.Len(t, page.Results, 1)
			require.Equal(t, tt.reason, page.Results[0].Reason)
			require.Contains(t, page.Results[0].Detail, tt.detail)
			var held int
			require.NoError(t, p.db.QueryRowContext(t.Context(), "SELECT count(*) FROM cross_seed_season_pack_cooldowns").Scan(&held))
			require.Zero(t, held, "an outage starts no season pack cooldown")
		})
	}
}

func TestLibraryScanAvailability_ThePauseAfterASearchShowsWhatItLeft(t *testing.T) {
	for _, tt := range []struct {
		name, message   string
		torrent, outage bool
		once, lost      string
		reject          int
		failed          int
		state           models.SearchSourceState
	}{
		{name: "season added", state: models.SearchSourceCompleted},
		{name: "season refused in an outage", outage: true, failed: 1, state: models.SearchSourceInterrupted, message: "TV was interrupted because Extra is unavailable: "},
		{name: "season failed with every client up", reject: http.StatusUnsupportedMediaType, failed: 1, state: models.SearchSourceCompleted},
		{name: "torrent refused in an outage", torrent: true, outage: true, failed: 1, state: models.SearchSourceInterrupted, message: "TV was interrupted because Extra is unavailable: "},
		{name: "season refused by a linked source that answers again", once: "Extra", failed: 1, state: models.SearchSourceCompleted},
		{name: "season refused by a source that answers again", once: "TV", failed: 1, state: models.SearchSourceCompleted},
		{name: "torrent refused by a Cross-seed instance that answers again", torrent: true, once: "Seeds", failed: 1, state: models.SearchSourceCompleted},
		{name: "season lost while the Cross-seed instance adds it", lost: "Seeds", failed: 1, state: models.SearchSourceCompleted},
		{name: "torrent lost while the Cross-seed instance adds it", torrent: true, lost: "Seeds", failed: 1, state: models.SearchSourceCompleted},
	} {
		t.Run(tt.name, func(t *testing.T) {
			p := newPacksRig(t, "TV", "Shows", "Extra", "Seeds")
			p.route("TV", "Seeds")
			p.route("Extra", "Seeds")
			p.linkMode("Shows", true)
			p.settings.ScheduleMaxSearches = 2
			p.clients["Seeds"].Reject = tt.reject
			during := func() {
				if tt.outage {
					p.down("Extra")
				}
				if tt.once != "" {
					p.failOnce(tt.once, func() {})
				}
				if tt.lost != "" {
					p.clients[tt.lost].loseAdd.Store(true)
				}
			}
			if tt.torrent {
				saved, err := p.store.GetSettings(t.Context())
				require.NoError(t, err)
				saved.GazelleEnabled = true
				_, err = p.store.UpsertSettings(t.Context(), saved)
				require.NoError(t, err)
				p.settings.GazelleSites = []string{opsHost}
				p.hold("TV", "Show1")
				p.site.during("Show1", during)
			} else {
				p.holdSeason("TV", "Azure")
				p.onSearch = during
			}
			p.holdSeason("Shows", "Brass")
			_, err := p.svc.startScheduledScan(t.Context(), p.settings, p.selection("TV", "Shows"))
			require.NoError(t, err)
			p.svc.searchMu.RLock()
			state := p.svc.searchState
			p.svc.searchMu.RUnlock()
			var paused *SearchRunStatus
			require.Eventually(t, func() bool {
				paused, err = p.svc.GetSearchRunStatus(t.Context())
				return err == nil && paused.NextRunAt != nil
			}, 10*time.Second, 10*time.Millisecond)

			p.svc.CancelSearchRun()
			p.waitRunEnd(t)

			require.Equal(t, tt.state, paused.Sources[0].State)
			require.Equal(t, tt.failed, paused.Sources[0].TorrentsFailed)
			require.Equal(t, map[bool]string{true: "Extra", false: tt.once + tt.lost}[tt.outage], paused.Sources[0].UnavailableInstanceName)
			require.Equal(t, models.CrossSeedSearchRunStatusCanceled, state.run.Status)
			ended := state.sourceStatuses()
			require.Equal(t, paused.Sources[0], ended[0], "the cancel changes nothing about a search that ended")
			require.Equal(t, models.SearchSourceStopped, ended[1].State)
			require.Contains(t, *state.run.ErrorMessage, tt.message)
		})
	}
}
