// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type sourcesSync struct {
	emptySync
	libraries map[int]*scheduleSyncManager
	reading   func(instanceID int)

	readingFiles func(read internalqb.FileListRead) error
	readingHash  func() error
	exports      atomic.Int32
	listsCopies  bool
}

func (s *sourcesSync) ExportTorrent(context.Context, int, string) ([]byte, string, string, error) {
	s.exports.Add(1)
	return nil, "", "", errors.New("no export")
}

func (s *sourcesSync) GetTorrentRefs(ctx context.Context, instanceID int, filter internalqb.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if s.reading != nil {
		s.reading(instanceID)
	}
	if s.readingHash != nil && len(filter.Hashes) > 0 {
		if err := s.readingHash(); err != nil {
			return nil, err
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return s.libraries[instanceID].GetTorrentRefs(ctx, instanceID, filter)
}

func (s *sourcesSync) GetCachedInstanceTorrents(_ context.Context, instanceID int) ([]internalqb.CrossInstanceTorrentView, error) {
	if !s.listsCopies {
		return nil, nil
	}
	return buildCrossInstanceViews(&models.Instance{ID: instanceID}, s.libraries[instanceID].torrents), nil
}

func (s *sourcesSync) GetTorrentRefsFresh(ctx context.Context, instanceID int, filter internalqb.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if s.reading != nil {
		s.reading(instanceID)
	}
	return s.libraries[instanceID].GetTorrentRefsFresh(ctx, instanceID, filter)
}

func (s *sourcesSync) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read internalqb.FileListRead) (map[string]qbt.TorrentFiles, error) {
	if s.readingFiles != nil {
		if err := s.readingFiles(read); err != nil {
			return nil, err
		}
	}
	return s.libraries[instanceID].GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func (s *sourcesSync) ExtractDomainFromURL(raw string) string {
	return (&gazelleSkipHashSyncManager{}).ExtractDomainFromURL(raw)
}

type sourceLibrary struct {
	instanceID int
	name       string
	sync       *scheduleSyncManager
}

func (l *sourceLibrary) add(label string, addedAgo time.Duration) string {
	return l.addAs(fmt.Sprintf("%040x", l.instanceID*100_000+len(l.sync.torrents)+1), label, ".flac", otherTracker, addedAgo)
}

func (l *sourceLibrary) addAs(hash, label, extension, tracker string, addedAgo time.Duration) string {
	name := label + " - " + label + " (2024) [FLAC]"
	l.sync.torrents = append(l.sync.torrents, qbt.Torrent{
		Hash: hash, Name: name, Progress: 1, Size: 123, TotalSize: 123, Tracker: tracker, AddedOn: time.Now().Add(-addedAgo).Unix(),
	})
	l.sync.filesByHash[hash] = qbt.TorrentFiles{{Name: name + "/" + label + extension, Size: 123}}
	return hash
}

type sourcesRig struct {
	*scheduleFixture
	path      string
	sync      *sourcesSync
	site      *cooldownSite
	libraries []*sourceLibrary
	settings  *models.CrossSeedSearchSettings
}

func newSourcesRig(t *testing.T, site *cooldownSite, names ...string) *sourcesRig {
	t.Helper()
	r := &sourcesRig{
		path:     testdb.CloneMigratedSQLite(t, "library-scan-sources"),
		sync:     &sourcesSync{libraries: map[int]*scheduleSyncManager{}},
		site:     site,
		settings: models.DefaultCrossSeedSearchSettings(),
	}
	r.settings.GazelleSites = []string{opsHost}
	r.settings.ScheduleMaxSearches = 1
	r.open(t, r.path)
	_, err := r.store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"})
	require.NoError(t, err)
	instances := r.svc.instanceStore.(*models.InstanceStore)
	for _, name := range names {
		instance, err := instances.Create(t.Context(), name, "http://localhost:8080", "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
		library := &scheduleSyncManager{}
		library.filesByHash = map[string]qbt.TorrentFiles{}
		r.sync.libraries[instance.ID] = library
		r.libraries = append(r.libraries, &sourceLibrary{instanceID: instance.ID, name: name, sync: library})
	}
	r.instanceID = r.libraries[0].instanceID
	return r
}

func (r *sourcesRig) open(t *testing.T, dbPath string, features ...string) {
	t.Helper()
	if features == nil {
		features = []string{string(experimental.MultiInstanceLibraryScan)}
	}
	db, err := database.New(dbPath, "")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	r.scheduleFixture = &scheduleFixture{
		db: db, store: store, notifier: &recordingNotifier{}, notices: systemnotice.New(nil), activity: newActivityLog(), instanceID: r.instanceIDOrZero(),
	}
	r.svc = testService(t, Parts{
		Instances: instances, CrossSeedStore: store, Settings: store, RunHistory: runhistory.New(db, nil), Sync: r.sync,
		Notifier: r.notifier, SystemNotices: r.notices, Activity: r.activity,
		GazelleRoute: fakeGazelleRoute("http://ops.test", testutil.ServeInProcess(r.site)),
		Experimental: experimental.New(features),
	})
	r.stopRunAtEnd(t)
}

func (r *sourcesRig) instanceIDOrZero() int {
	if len(r.libraries) == 0 {
		return 0
	}
	return r.libraries[0].instanceID
}

func (r *sourcesRig) restart(t *testing.T) {
	t.Helper()
	require.NoError(t, r.db.Close())
	r.open(t, r.path)
	r.svc.ReconcileInterruptedRuns(t.Context())
}

func (r *sourcesRig) selection() []int {
	ids := make([]int, 0, len(r.libraries))
	for _, library := range r.libraries {
		ids = append(ids, library.instanceID)
	}
	return ids
}

func (r *sourcesRig) searchedLongAgo(t *testing.T, instanceID int, hashes ...string) {
	t.Helper()
	tx, err := r.db.BeginTx(t.Context(), nil)
	require.NoError(t, err)
	for _, hash := range hashes {
		_, err := tx.ExecContext(t.Context(), `INSERT INTO cross_seed_search_history (instance_id, torrent_hash, last_searched_at) VALUES (?, ?, ?)`,
			instanceID, hash, time.Now().Add(-48*time.Hour).UTC())
		require.NoError(t, err)
	}
	require.NoError(t, tx.Commit())
}

func (r *sourcesRig) finish(t *testing.T, id int64) *models.CrossSeedSearchRun {
	t.Helper()
	r.waitRunEnd(t)
	run, err := r.store.GetSearchRun(t.Context(), id)
	require.NoError(t, err)
	return run
}

func (r *sourcesRig) scheduled(t *testing.T) *models.CrossSeedSearchRun {
	t.Helper()
	run, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection())
	require.NoError(t, err)
	return r.finish(t, run.ID)
}

func (r *sourcesRig) manualOptions() SearchRunOptions {
	return SearchRunOptions{InstanceIDs: r.selection(), SitePick: r.settings.SitePick}
}

func (r *sourcesRig) takeSearched() []string {
	r.site.mu.Lock()
	defer r.site.mu.Unlock()
	browsed := requestsOf(r.site.requests, "browse")
	labels := make([]string, 0, len(browsed))
	for _, req := range browsed {
		labels = append(labels, strings.TrimSuffix(path.Base(req.query), ".flac"))
	}
	r.site.requests = nil
	return labels
}

func (r *sourcesRig) searchedByRun(t *testing.T, run func(*testing.T) *models.CrossSeedSearchRun) []string {
	t.Helper()
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run(t).Status)
	return r.takeSearched()
}

func TestLibraryScanSources_FirstSearchesOfEverySourceTakeTheSharedLimitBeforeRepeats(t *testing.T) {
	const (
		movies, tv = 300, 1000
		limit      = 400
	)
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
	rig.settings.ScheduleMaxSearches = limit
	want := make([]string, 0, limit)
	for n := range movies {
		rig.libraries[0].add(fmt.Sprintf("Movie%04d", n), time.Duration(movies-n)*time.Minute)
		want = append(want, fmt.Sprintf("Movie%04d", movies-1-n))
	}
	repeats := make([]string, 0, tv)
	for n := range tv {
		repeats = append(repeats, rig.libraries[1].add(fmt.Sprintf("Show%04d", n), time.Duration(tv-n)*time.Minute))
		if n < limit-movies {
			want = append(want, fmt.Sprintf("Show%04d", tv-1-n))
		}
	}
	rig.libraries[0].add("AgedMovie", 30*24*time.Hour)
	rig.searchedLongAgo(t, rig.libraries[1].instanceID, repeats...)

	state := rig.scheduledState(t)
	run := state.run

	require.Equal(t, want, rig.takeSearched(), "300 first searches, then 100 repeats, each newest first")
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
	require.Equal(t, movies+tv, run.TotalTorrents, "the age window leaves out the aged movie")
	require.Equal(t, limit, run.Processed)
	require.Equal(t, limit, run.SearchLimit)
	require.Equal(t, 900, run.WaitingTorrents)
	require.Equal(t, limit, run.TorrentsSkipped, "a search with no match is skipped, and the 900 that wait are not")
	require.Zero(t, run.TorrentsFailed)
	sources := state.sourceStatuses()
	require.Equal(t, []int{movies, limit - movies}, []int{sources[0].Processed, sources[1].Processed})
	require.Equal(t, []int{0, 900}, []int{sources[0].WaitingTorrents, sources[1].WaitingTorrents})
	require.Equal(t, "Stopped at the limit of 400 searches. 900 torrents wait for the next run.", *run.Message)
}

func TestLibraryScanSources_LimitOfOneRotatesAcrossRunsAndRestarts(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "Empty", "Music", "Books")
	rig.libraries[0].addAs(fmt.Sprintf("%040x", 99), "Skipped", ".mkv", otherTracker, time.Minute)
	for _, library := range rig.libraries {
		if library.name == "Empty" {
			continue
		}
		library.add(library.name+"1", time.Hour)
		library.add(library.name+"2", 2*time.Hour)
	}

	var first *models.CrossSeedSearchRun
	logbudget.AssertSilent(t, func() { first = rig.scheduled(t) }, "failed to save the turn")
	require.Equal(t, []string{"Movies1"}, rig.takeSearched(), "the skipped candidate keeps the turn of its source and spends no search")
	require.Equal(t, 2, first.Processed)
	require.Equal(t, 5, first.WaitingTorrents)

	for _, want := range []string{"Music1", "Books1", "Movies2", "Music2", "Books2"} {
		rig.restart(t)
		require.Equal(t, []string{want}, rig.searchedByRun(t, rig.scheduled))
	}
	rig.restart(t)
	require.Empty(t, rig.searchedByRun(t, rig.scheduled), "nothing is due")
}

func TestLibraryScanSources_NewTorrentsOnOneSourceDoNotStarveTheRepeatsOfAnother(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Music")
	rig.settings.ScheduleMaxSearches = 2
	for _, library := range rig.libraries[1:] {
		rig.searchedLongAgo(t, library.instanceID, library.add(library.name+"1", time.Hour), library.add(library.name+"2", 2*time.Hour))
	}
	for day, repeat := range []string{"TV1", "Music1", "TV2", "Music2"} {
		rig.restart(t)
		fresh := fmt.Sprintf("Fresh%d", day)
		rig.libraries[0].add(fresh, time.Minute)
		require.Equal(t, []string{fresh, repeat}, rig.searchedByRun(t, rig.scheduled))
	}
}

func TestLibraryScanSources_ManualRunTakesTurnsWithItsOwnOrderAndLeavesTheScheduleAlone(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
	rig.libraries[0].add("MovieAged", 40*24*time.Hour)
	repeat := rig.libraries[0].add("MovieRepeat", 3*time.Hour)
	rig.libraries[0].add("MovieNew", time.Hour)
	agedRepeat := rig.libraries[0].add("MovieAgedRepeat", 50*24*time.Hour)
	rig.libraries[1].add("Show1", 2*time.Hour)
	rig.libraries[1].add("Show2", time.Hour)
	rig.searchedLongAgo(t, rig.libraries[0].instanceID, repeat, agedRepeat)
	started := time.Now().Add(-time.Hour).UTC().Truncate(time.Second)
	require.NoError(t, rig.store.SetLastScheduledSearchRun(t.Context(), started))
	saved := map[models.LibraryScanQueue]int{models.LibraryScanFirstSearches: rig.libraries[0].instanceID, models.LibraryScanRepeats: rig.libraries[1].instanceID}
	for queue, instanceID := range saved {
		require.NoError(t, rig.store.SaveLibraryScanTurn(t.Context(), queue, instanceID))
	}

	opts := rig.manualOptions()
	opts.MaxAddedAgeDays = 30
	opts.ScheduleMaxSearches, opts.ScheduleMaxAgeDays = 1, 1
	started2, err := rig.svc.StartSearchRun(t.Context(), opts)
	require.NoError(t, err)
	run := rig.finish(t, started2.ID)

	require.Equal(t, []string{"MovieAged", "Show1", "MovieRepeat", "Show2", "MovieNew"}, rig.takeSearched(),
		"library order in turns: a repeat keeps its place, and an old torrent gets its first search but no repeat")
	require.Zero(t, run.SearchLimit)
	require.Zero(t, run.WaitingTorrents)
	turns, err := rig.store.LibraryScanTurns(t.Context())
	require.NoError(t, err)
	require.Equal(t, saved, turns)
	last, _, err := rig.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	require.True(t, started.Equal(last))

	rig.libraries[0].add("MovieNext", time.Minute)
	rig.libraries[1].add("ShowNext", time.Minute)
	require.Equal(t, []string{"ShowNext"}, rig.searchedByRun(t, rig.scheduled), "the schedule goes on after Movies")
}

func TestLibraryScanSources_CrashDuringARunGrantsNoSecondBudgetInTheInterval(t *testing.T) {
	arrived, release := make(chan struct{}), make(chan struct{})
	var held atomic.Bool
	site := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		if strings.Contains(req.query, "Show1") && held.CompareAndSwap(false, true) {
			close(arrived)
			<-release
		}
		answerNoMatch(req, w)
	})
	rig := newSourcesRig(t, site, "Movies", "TV")
	rig.settings.ScheduleMaxSearches = 3
	for n := range 3 {
		rig.libraries[0].add(fmt.Sprintf("Movie%d", n+1), time.Duration(n+1)*time.Hour)
		rig.libraries[1].add(fmt.Sprintf("Show%d", n+1), time.Duration(n+1)*time.Hour)
	}
	_, err := rig.svc.PatchSearchSettings(t.Context(), SearchSettingsPatch{InstanceIDSet: true, InstanceID: &rig.libraries[0].instanceID, SitePick: &rig.settings.SitePick, ScheduleEnabled: new(true), ScheduleIntervalHours: new(6)})
	require.NoError(t, err)
	rig.drainWake()
	started, err := rig.svc.startScheduledScan(t.Context(), rig.settings, rig.selection())
	require.NoError(t, err)
	select {
	case <-arrived:
	case <-time.After(10 * time.Second):
		t.Fatal("the second source was not searched")
	}
	crashed := filepath.Join(t.TempDir(), "crashed.db")
	_, err = rig.db.ExecContext(t.Context(), `VACUUM INTO ?`, crashed)
	require.NoError(t, err)
	close(release)
	rig.waitRunEnd(t)
	require.Equal(t, []string{"Movie1", "Show1", "Movie2"}, rig.takeSearched())
	require.NoError(t, rig.db.Close())

	rig.open(t, crashed)
	rig.svc.ReconcileInterruptedRuns(t.Context())
	interrupted, err := rig.store.GetSearchRun(t.Context(), started.ID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedSearchRunStatusFailed, interrupted.Status)
	wait := rig.svc.libraryScheduleTick(t.Context())
	require.Greater(t, wait, 5*time.Hour, "the start of the crashed run holds the schedule for its interval")
	require.Empty(t, rig.takeSearched())
	require.Len(t, rig.runs(t), 1)

	require.Equal(t, []string{"Show1", "Movie2", "Show2"}, rig.searchedByRun(t, rig.scheduled), "the next run starts after the last turn that the crash left behind")

	rig.setLastStart(t, 7*time.Hour)
	require.Equal(t, 6*time.Hour, rig.svc.libraryScheduleTick(t.Context()), "the due schedule starts a run")
	rig.waitRunEnd(t)
	require.Equal(t, []string{"Movie3"}, rig.takeSearched())
}

func TestLibraryScanSources_ScheduledRunStartsOnlyWithItsClockSaved(t *testing.T) {
	rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
	rig.libraries[0].add("Movie1", time.Hour)
	_, err := rig.store.GetSearchSettings(t.Context())
	require.NoError(t, err)
	_, err = rig.db.ExecContext(t.Context(), `CREATE TRIGGER fail_last_start BEFORE INSERT ON cross_seed_search_settings
		WHEN NEW.last_scheduled_run_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'database is locked'); END`)
	require.NoError(t, err)

	_, err = rig.svc.startScheduledScan(t.Context(), rig.settings, rig.selection())
	require.ErrorContains(t, err, "database is locked")
	require.Empty(t, rig.runs(t), "a run whose start is lost on restart does not begin")
	require.False(t, rig.svc.searchRunActive())

	_, err = rig.db.ExecContext(t.Context(), `DROP TRIGGER fail_last_start`)
	require.NoError(t, err)
	require.Equal(t, []string{"Movie1"}, rig.searchedByRun(t, rig.scheduled))
}

func TestLibraryScanSources_TheSameTorrentHasItsOwnHistoryExclusionsAndCooldownOnEachSource(t *testing.T) {
	const hash = "abcdef0123456789abcdef0123456789abcdef01"
	t.Run("search history and cooldown", func(t *testing.T) {
		rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV", "Music")
		for _, library := range rig.libraries {
			library.addAs(hash, "Shared", ".flac", otherTracker, time.Hour)
		}
		require.NoError(t, rig.store.UpsertSearchHistory(t.Context(), rig.libraries[0].instanceID, hash, time.Now().UTC()))
		rig.searchedLongAgo(t, rig.libraries[1].instanceID, hash)

		for due := 2; due >= 0; due-- {
			run := rig.scheduled(t)
			require.Equal(t, due, run.TotalTorrents, "Movies waits for its Cooldown, and a search on one source leaves the other source due")
			require.Len(t, rig.takeSearched(), min(due, 1))
		}
	})
	t.Run("tracker exclusions and duplicates", func(t *testing.T) {
		rig := newSourcesRig(t, newCooldownSite(answerNoMatch), "Movies", "TV")
		rig.settings.ScheduleMaxSearches = 400
		rig.libraries[0].addAs(hash, "Shared", ".flac", otherTracker, time.Hour)
		rig.libraries[0].addAs(fmt.Sprintf("%040x", 7), "Shared", ".flac", "https://home.opsfet.ch/announce", time.Hour)
		rig.libraries[1].addAs(hash, "Shared", ".flac", otherTracker, time.Hour)

		state := rig.scheduledState(t)
		require.Equal(t, []string{"Shared"}, rig.takeSearched(), "only TV lacks a copy from Orpheus")
		status := state.sourceStatuses()
		require.Equal(t, map[string]int{runresult.NoSite.Code(): 1}, status[0].ReasonCounts)
		require.Equal(t, map[string]int{runresult.NoMatch.Code(): 1}, status[1].ReasonCounts)
		require.Equal(t, 1, status[0].TotalTorrents, "the two copies on Movies are one candidate")
	})
}

func (r *sourcesRig) scheduledState(t *testing.T) *searchRunState {
	t.Helper()
	gate := make(chan struct{})
	r.site.mu.Lock()
	answer := r.site.answer
	r.site.answer = func(req siteRequest, w http.ResponseWriter) {
		<-gate
		answer(req, w)
	}
	r.site.mu.Unlock()
	run, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection())
	require.NoError(t, err)
	r.svc.searchMu.RLock()
	state := r.svc.searchState
	r.svc.searchMu.RUnlock()
	close(gate)
	r.finish(t, run.ID)
	require.NotNil(t, state)
	return state
}
