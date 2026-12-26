// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

const (
	failureTarget          = "failures"
	resultTarget           = "results"
	noticeTarget           = "notices"
	failureAndNoticeTarget = "failures and notices"
	everyEventTarget       = "no list of events"

	idleWorker      = notifications.EventBackupFailed
	deliveryWorkers = 2

	runFailedEvent    = string(notifications.EventCrossSeedSearchFailed)
	runSucceededEvent = string(notifications.EventCrossSeedSearchSucceeded)
	systemNoticeEvent = string(notifications.EventSystemNotice)
)

type delivery struct {
	Event string `json:"event"`
	Data  struct {
		Subject      string `json:"subject"`
		Message      string `json:"message"`
		InstanceID   *int   `json:"instance_id"`
		InstanceName string `json:"instance_name"`
	} `json:"data"`
}

type alertRig struct {
	*clientsRig
	service *notifications.Service

	mu       sync.Mutex
	received map[string][]delivery
	idle     chan struct{}
	allIdle  chan struct{}
}

func newAlertRig(t *testing.T, names ...string) *alertRig {
	t.Helper()
	r := &alertRig{clientsRig: newClientsRig(t, names...), received: map[string][]delivery{}, idle: make(chan struct{}), allIdle: make(chan struct{})}
	hook := httptest.NewServer(r)
	t.Cleanup(hook.Close)
	store := models.NewNotificationTargetStore(r.db)
	for target, events := range map[string][]string{
		failureTarget: {runFailedEvent}, resultTarget: {runSucceededEvent}, noticeTarget: {systemNoticeEvent}, failureAndNoticeTarget: {runFailedEvent, systemNoticeEvent}, everyEventTarget: nil, string(idleWorker): {string(idleWorker)},
	} {
		endpoint := hook.URL + "/?target=" + url.QueryEscape(target)
		_, err := store.Create(t.Context(), &models.NotificationTargetCreate{
			Name: target, URL: "notifiarrapi://key?endpoint=" + url.QueryEscape(endpoint), Enabled: true, EventTypes: events,
		})
		require.NoError(t, err)
	}
	r.service = notifications.NewService(store, r.stores, zerolog.Nop())
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)
	r.service.Start(ctx)
	r.parts.Notifier = r.service
	r.restart(string(experimental.MultiInstanceLibraryScan))
	return r
}

func (r *alertRig) ServeHTTP(_ http.ResponseWriter, req *http.Request) {
	var got delivery
	if err := json.NewDecoder(req.Body).Decode(&got); err != nil {
		r.t.Error(err)
	}
	target := req.URL.Query().Get("target")
	switch {
	case target == string(idleWorker):
		r.idle <- struct{}{}
		<-r.allIdle
	case got.Event != string(idleWorker):
		r.mu.Lock()
		defer r.mu.Unlock()
		r.received[target] = append(r.received[target], got)
	}
}

func (r *alertRig) restart(features ...string) {
	r.t.Helper()
	r.notices = systemnotice.New(r.service)
	r.parts.SystemNotices = r.notices
	r.start(features...)
}

func (r *alertRig) delivered() map[string][]delivery {
	r.t.Helper()
	for range deliveryWorkers {
		r.service.Notify(r.t.Context(), notifications.Event{Type: idleWorker, ErrorMessage: "idle"})
	}
	for range deliveryWorkers {
		<-r.idle
	}
	r.mu.Lock()
	received := r.received
	r.received = map[string][]delivery{}
	r.mu.Unlock()
	for range deliveryWorkers {
		r.allIdle <- struct{}{}
	}
	return received
}

func (r *alertRig) requireDelivered(want map[string]string, texts ...string) map[string][]delivery {
	r.t.Helper()
	got, received := map[string]string{}, r.delivered()
	for target, deliveries := range received {
		for _, one := range deliveries {
			got[target] = strings.TrimPrefix(got[target]+", "+one.Event, ", ")
		}
	}
	require.Equal(r.t, want, got)
	for _, deliveries := range received {
		require.Nil(r.t, deliveries[0].Data.InstanceID, "no instance signs for the others")
		for _, text := range texts {
			require.Contains(r.t, deliveries[0].Data.Message, text)
		}
	}
	return received
}

var (
	noMessages = map[string]string{}
	aSummary   = map[string]string{resultTarget: runSucceededEvent, everyEventTarget: runSucceededEvent}
	aNewOutage = map[string]string{failureTarget: runFailedEvent, resultTarget: runSucceededEvent, failureAndNoticeTarget: runFailedEvent, everyEventTarget: runFailedEvent}
	aNewBlock  = map[string]string{failureTarget: runFailedEvent, noticeTarget: systemNoticeEvent, failureAndNoticeTarget: systemNoticeEvent, everyEventTarget: runFailedEvent}
	aNotice    = map[string]string{noticeTarget: systemNoticeEvent, failureAndNoticeTarget: systemNoticeEvent}
)

func (r *alertRig) schedule(names ...string) {
	r.t.Helper()
	r.save(r.t, SearchSettingsPatch{
		InstanceIDs: new(r.selection(names...)), SitePick: &r.settings.SitePick,
		ScheduleEnabled: new(true), ScheduleIntervalHours: new(6),
	})
}

func (r *alertRig) turnOn(name string) {
	r.t.Helper()
	_, err := r.stores.SetActiveState(r.t.Context(), r.clients[name].id, true)
	require.NoError(r.t, err)
}

func (r *alertRig) due() {
	r.t.Helper()
	r.setLastStart(r.t, 7*time.Hour)
	r.svc.scheduleMu.Lock()
	r.svc.scheduleRetryAt = time.Time{}
	r.svc.scheduleMu.Unlock()
}

func (r *alertRig) ended(status models.CrossSeedSearchRunStatus) *models.CrossSeedSearchRun {
	r.t.Helper()
	r.waitRunEnd(r.t)
	list, err := r.svc.ListSearchRuns(r.t.Context(), 0, models.CrossSeedRunFilterAll, 1, 0)
	require.NoError(r.t, err)
	require.Equal(r.t, status, list.Runs[0].Status)
	return list.Runs[0].CrossSeedSearchRun
}

func (r *alertRig) tick(status models.CrossSeedSearchRunStatus) *models.CrossSeedSearchRun {
	r.t.Helper()
	r.due()
	require.Equal(r.t, 6*time.Hour, r.svc.libraryScheduleTick(r.t.Context()), "the next run waits for the normal interval")
	return r.ended(status)
}

func (r *alertRig) blockedTick(reason string) {
	r.t.Helper()
	r.due()
	r.requireBlockedTick(r.t, reason)
}

func (r *alertRig) requireAmongFailures(run *models.CrossSeedSearchRun, warning string) {
	r.t.Helper()
	list, err := r.svc.ListSearchRuns(r.t.Context(), 0, models.CrossSeedRunFilterFailed, 1, 0)
	require.NoError(r.t, err)
	require.Equal(r.t, run.ID, list.Runs[0].ID)
	require.Contains(r.t, *list.Runs[0].ErrorMessage, warning)
}

const (
	endedSuccess = models.CrossSeedSearchRunStatusSuccess
	endedPartial = models.CrossSeedSearchRunStatusPartial
)

func TestLibraryScanAlerts_EachOutageAlertsOnce(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV", "Music")
	r.hold("Movies", "Movie1")
	r.schedule("Movies", "TV", "Music")

	r.tick(endedSuccess)
	r.requireDelivered(aSummary, "Cross-seeds added: 1")
	r.tick(endedSuccess)
	r.requireDelivered(noMessages)

	r.down("Movies")
	run := r.tick(endedPartial)
	require.Zero(t, run.CrossSeedsAdded)
	first := r.requireDelivered(aNewOutage, "New outage: Movies\n", "Movies was not searched: ", "Its torrents wait for the next run", "\nMovies: not searched\n", "TV: ", "Music: ")
	require.Equal(t, "Library Scan completed with warnings", first[failureTarget][0].Data.Subject)
	require.Equal(t, "Movies, TV, Music", first[failureTarget][0].Data.InstanceName)

	r.requireAmongFailures(r.tick(endedPartial), "Movies was not searched: ")
	r.requireDelivered(noMessages)
	r.restart(string(experimental.MultiInstanceLibraryScan))
	r.requireAmongFailures(r.tick(endedPartial), "Movies was not searched: ")
	r.requireDelivered(noMessages)

	r.down("TV")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "New outage: TV\n", "Movies was not searched: ", "TV was not searched: ")

	r.hold("Music", "Song1")
	r.tick(endedPartial)
	r.requireDelivered(aSummary, "Status: completed with warnings\nCross-seeds added: 1\n", "Movies was not searched: ")

	r.up("Movies")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
	r.down("Movies")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "New outage: Movies\n")

	r.schedule("TV", "Music")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
	r.schedule("Movies", "TV", "Music")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "New outage: Movies\n")

	r.turnOff("TV")
	r.up("Movies")
	run = r.tick(endedSuccess)
	require.Equal(t, models.SearchSourceDisabled, run.Sources[1].State)
	r.requireDelivered(noMessages)

	r.down("Movies")
	r.hold("Music", "Song2", "Song3", "Song4")
	broken := r.site.offers["Song2"]
	broken.data = []byte("not a torrent")
	r.site.offers["Song2"] = broken
	r.save(t, SearchSettingsPatch{ScheduleMaxSearches: new(2)})
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "\nTV: turned off in qui\n", "\nMusic: completed, 2 of 3 processed, 1 added, 1 failed, 1 waiting\n")
}

func TestLibraryScanAlerts_AnotherClientOfTheSameInstanceIsAnotherOutage(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV", "Seeds")
	r.route("Movies", "Seeds")
	r.schedule("Movies", "TV")

	r.down("Seeds")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "Movies was not searched because Seeds is unavailable: ")
	r.up("Seeds")
	r.down("Movies")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "Movies was not searched: ")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)

	r.up("Movies")
	r.turnOff("Seeds")
	run := r.tick(endedPartial)
	require.Contains(t, *run.ErrorMessage, "Seeds is unavailable: ")
	r.requireDelivered(noMessages)
}

func TestLibraryScanAlerts_ADropAfterARecoveryIsNew(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.hold("TV", "Show1")
	r.schedule("Movies", "TV")
	r.down("Movies")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "TV: completed, 1 of 1 processed, 1 added")

	r.up("Movies")
	r.svc.clientCheckGap = 1
	r.hold("Movies", "Movie1", "Movie2", "Movie3")
	r.hold("TV", "Show2")
	r.site.during("Show2", func() { r.down("Movies") })
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "Movies was interrupted: ", "2 of its 3 torrents wait for the next run", "Movies: interrupted, 1 of 3 processed, 1 added")
}

func TestLibraryScanAlerts_ARunThatEndsBadlyTellsEachTargetOfItsOutage(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.svc.clientCheckGap = 1
	r.hold("Movies", "Movie1", "Movie2")
	r.hold("TV", "Show1", "Show2", "Show3")
	r.schedule("Movies", "TV")
	requireBadEnd := func(status models.CrossSeedSearchRunStatus) {
		t.Helper()
		r.tick(status)
		for target, got := range r.requireDelivered(aNewOutage, "Status: "+string(status), "New outage: Movies") {
			require.Equal(t, "Cross-seed seeded search failed", got[0].Data.Subject, target)
		}
	}

	r.site.during("Show1", func() { r.down("Movies"); r.down("TV") })
	requireBadEnd(models.CrossSeedSearchRunStatusFailed)

	r.up("TV")
	r.schedule("TV")
	r.schedule("Movies", "TV")
	r.site.during("Show2", r.svc.CancelSearchRun)
	requireBadEnd(models.CrossSeedSearchRunStatusCanceled)

	clear(r.site.offers)
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
}

func TestLibraryScanAlerts_ADeselectionEndsTheOutage(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.hold("TV", "Show1")
	r.schedule("Movies", "TV")
	r.down("Movies")
	r.site.during("Show1", func() {
		if _, err := r.svc.PatchSearchSettings(t.Context(), SearchSettingsPatch{InstanceIDs: new(r.selection("TV"))}); err != nil {
			t.Error(err)
		}
	})
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "New outage: Movies\n")

	r.schedule("Movies", "TV")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage, "New outage: Movies\n")

	r.schedule("TV")
	_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceIDs: r.selection("Movies", "TV"), SitePick: r.settings.SitePick})
	require.NoError(t, err)
	r.ended(endedPartial)
	r.requireDelivered(aNewOutage, "Kind: manual", "New outage: Movies\n")
}

func TestLibraryScanAlerts_EveryStartOfARunSharesTheAlerts(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.schedule("Movies", "TV")
	r.down("Movies")
	r.due()
	_, err := r.svc.RunScheduledSearchNow(t.Context())
	require.NoError(t, err)
	r.ended(endedPartial)
	r.requireDelivered(aNewOutage, "Kind: scheduled")

	manual := func() {
		t.Helper()
		_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceIDs: r.selection("Movies", "TV"), SitePick: r.settings.SitePick})
		require.NoError(t, err)
	}
	manual()
	r.ended(endedPartial)
	r.requireDelivered(aSummary, "Kind: manual", "Movies was not searched: ")

	r.up("Movies")
	manual()
	r.ended(endedSuccess)
	r.requireDelivered(aSummary, "Kind: manual")
	r.down("Movies")
	manual()
	r.ended(endedPartial)
	r.requireDelivered(aNewOutage, "Kind: manual")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)

	r.up("Movies")
	r.hold("TV", "Show1", "Show2")
	r.site.during("Show1", r.svc.CancelSearchRun)
	manual()
	r.ended(models.CrossSeedSearchRunStatusCanceled)
	r.requireDelivered(map[string]string{failureTarget: runFailedEvent, failureAndNoticeTarget: runFailedEvent, everyEventTarget: runFailedEvent}, "Status: canceled")
}

func TestLibraryScanAlerts_ABlockedScheduleAlertsOnceForEachOutage(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.schedule("Movies", "TV")
	r.turnOff("Movies")
	r.turnOff("TV")
	r.blockedTick(scheduleBlockedInstancesDisabled)
	r.requireDelivered(aNotice)

	r.turnOn("TV")
	r.down("TV")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock, "TV was not searched: ")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(noMessages)
	r.restart(string(experimental.MultiInstanceLibraryScan))
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(noMessages)

	r.turnOn("Movies")
	r.down("Movies")
	_, err := r.svc.RunScheduledSearchNow(t.Context())
	require.ErrorIs(t, err, ErrInvalidRequest)
	r.requireDelivered(noMessages, "the answer tells who pressed the button")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock, "Movies was not searched: ")

	r.up("TV")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
	r.down("TV")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)

	r.up("TV")
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
	r.turnOff("TV")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNotice)
	require.Len(t, r.runs(t), 2, "a run that did not start did not fail")
}

func TestLibraryScanAlerts_OneSelectedInstance(t *testing.T) {
	r := newAlertRig(t, "Movies", "Seeds")
	r.route("Movies", "Seeds")
	r.schedule("Movies")
	r.down("Seeds")
	for _, want := range []map[string]string{aNewBlock, noMessages} {
		r.blockedTick(scheduleBlockedInstancesUnavailable)
		r.requireDelivered(want)
	}
	r.up("Seeds")
	r.tick(endedSuccess)
	r.requireDelivered(noMessages)
	r.drop("Seeds")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)

	r.up("Seeds")
	_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceIDs: r.selection("Movies"), SitePick: r.settings.SitePick})
	require.NoError(t, err)
	r.waitRunEnd(t)
	r.delivered()
	r.drop("Seeds")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)

	r.up("Seeds")
	r.tick(endedSuccess)
	r.requireDelivered(noMessages)
	r.turnOff("Seeds")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNotice)

	r.turnOn("Seeds")
	r.down("Movies")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)
	r.sync.lookup = func() error { return fmt.Errorf("%w: database is locked", qbittorrent.ErrLoadInstance) }
	r.due()
	require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
	r.requireDelivered(map[string]string{failureTarget: runFailedEvent, failureAndNoticeTarget: runFailedEvent, everyEventTarget: runFailedEvent}, "database is locked")
}

func TestLibraryScanAlerts_ACanceledScanStillShowsTheRecovery(t *testing.T) {
	r := newAlertRig(t, "Movies")
	r.hold("Movies", "Movie1", "Movie2")
	r.schedule("Movies")
	r.down("Movies")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)

	r.up("Movies")
	r.site.during("Movie1", r.svc.CancelSearchRun)
	_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceIDs: r.selection("Movies"), SitePick: r.settings.SitePick})
	require.NoError(t, err)
	r.ended(models.CrossSeedSearchRunStatusCanceled)
	r.delivered()

	r.drop("Movies")
	r.blockedTick(scheduleBlockedInstancesUnavailable)
	r.requireDelivered(aNewBlock)
}

func TestLibraryScanAlerts_TheFeatureOffKeepsItsNotifications(t *testing.T) {
	r := newAlertRig(t, "Movies")
	r.restart()
	r.save(t, SearchSettingsPatch{
		InstanceIDSet: true, InstanceID: &r.clients["Movies"].id, SitePick: &r.settings.SitePick,
		ScheduleEnabled: new(true), ScheduleIntervalHours: new(6),
	})
	r.hold("Movies", "Movie1")
	offline := map[string]string{failureTarget: runFailedEvent, failureAndNoticeTarget: runFailedEvent, everyEventTarget: runFailedEvent}

	r.down("Movies")
	r.due()
	require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
	r.requireDelivered(offline, "The Library Scan schedule could not start a run: ")
	r.due()
	require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
	r.requireDelivered(noMessages)
	r.restart()
	r.due()
	require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
	r.requireDelivered(offline)
	require.Empty(t, r.notices.List())

	r.up("Movies")
	r.due()
	require.Equal(t, 6*time.Hour, r.svc.libraryScheduleTick(t.Context()))
	r.waitRunEnd(t)
	end := r.delivered()
	require.Len(t, end, 2)
	for _, target := range []string{resultTarget, everyEventTarget} {
		require.Len(t, end[target], 1)
		require.Equal(t, "Cross-seed seeded search completed", end[target][0].Data.Subject)
		require.Equal(t, r.clients["Movies"].id, *end[target][0].Data.InstanceID)
		require.True(t, strings.HasPrefix(end[target][0].Data.Message, "Instance: Movies\nRun: 1\nKind: scheduled\nStatus: success\nProcessed: 1/1\n"), end[target][0].Data.Message)
	}
}

func TestLibraryScanAlerts_NothingWritesTheAlertsWhileTheFeatureIsOff(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	alerts := func() string {
		t.Helper()
		var stored string
		require.NoError(t, r.db.QueryRowContext(t.Context(), "SELECT outage_alerts FROM cross_seed_search_settings WHERE id = 1").Scan(&stored))
		return stored
	}
	pick := func(name string) {
		t.Helper()
		r.save(t, SearchSettingsPatch{InstanceIDSet: true, InstanceID: &r.clients[name].id, SitePick: &r.settings.SitePick, ScheduleEnabled: new(true), ScheduleIntervalHours: new(6)})
	}
	use := func() {
		t.Helper()
		pick("TV")
		pick("Movies")
		r.due()
		require.Equal(t, 6*time.Hour, r.svc.libraryScheduleTick(t.Context()))
		r.waitRunEnd(t)
		r.drop("Movies")
		r.due()
		require.Equal(t, libraryScheduleRetryDelay, r.failedTick(t))
		r.up("Movies")
	}
	pick("Movies")
	known := fmt.Sprintf(`{"%[1]d":{"unavailableInstanceId":%[1]d}}`, r.clients["Movies"].id)
	_, err := r.db.ExecContext(t.Context(), "UPDATE cross_seed_search_settings SET outage_alerts = ? WHERE id = 1", known)
	require.NoError(t, err)

	r.restart()
	use()
	require.Equal(t, known, alerts())
	r.restart(string(experimental.MultiInstanceLibraryScan))
	use()
	require.NotEqual(t, known, alerts())
}

func TestLibraryScanAlerts_AnAlertThatIsNotSavedComesAgain(t *testing.T) {
	r := newAlertRig(t, "Movies", "TV")
	r.schedule("Movies", "TV")
	_, err := r.db.ExecContext(t.Context(), `CREATE TRIGGER full_disk BEFORE UPDATE OF outage_alerts ON cross_seed_search_settings BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
	require.NoError(t, err)
	r.down("Movies")
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage)
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage)
	_, err = r.db.ExecContext(t.Context(), "DROP TRIGGER full_disk")
	require.NoError(t, err)
	r.tick(endedPartial)
	r.requireDelivered(aNewOutage)
	r.tick(endedPartial)
	r.requireDelivered(noMessages)
}
