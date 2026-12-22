// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"testing/synctest"
	"time"
	"unsafe"

	"github.com/alexedwards/scs/v2"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/auth"
	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/config"
	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/dbshrink"
	"github.com/autobrr/qui/internal/services/dirscan"
	"github.com/autobrr/qui/internal/services/discscan"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/license"
	"github.com/autobrr/qui/internal/services/livesamples"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/peeraddress"
	"github.com/autobrr/qui/internal/services/peerclienticons"
	"github.com/autobrr/qui/internal/services/problemreport"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/services/share"
	"github.com/autobrr/qui/internal/services/sharetracker"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/services/trackericons"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/services/transferhistory"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/internal/update"
	"github.com/autobrr/qui/internal/web"
)

type routeKey struct {
	Method string
	Path   string
}

func TestNewServerRegistersStreamManagerAsSyncSink(t *testing.T) {
	clientPool := &qbittorrent.ClientPool{}

	server := NewServer(&Dependencies{
		Config:     &config.AppConfig{Config: &domain.Config{BaseURL: "/"}},
		ClientPool: clientPool,
	})

	require.NotNil(t, server.streamManager, "expected stream manager to be initialized")

	sinks := getClientPoolSyncEventSinks(t, clientPool)
	require.Len(t, sinks, 1, "expected client pool to have one sync sink registered")
	require.Same(t, server.streamManager, sinks[0], "stream manager should be registered as sync sink")
}

func TestServerShutdownTwiceEndsStreamsWithoutPanic(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := NewServer(&Dependencies{
			Config: &config.AppConfig{Config: &domain.Config{BaseURL: "/"}},
		})

		require.NoError(t, server.Shutdown(t.Context()))
		require.NoError(t, server.Shutdown(t.Context()))

		synctest.Wait()
		select {
		case <-server.stopping.Done():
		default:
			t.Fatal("shutdown signal was not sent")
		}
	})
}

func newServerCheckingHandlerPanics(t *testing.T, deps *Dependencies) *Server {
	t.Helper()
	server := NewServer(deps)
	server.logger = server.logger.Hook(zerolog.HookFunc(func(_ *zerolog.Event, _ zerolog.Level, message string) {
		if message == "log system error" {
			t.Error("API handler panicked; see recovery log")
		}
	}))
	return server
}

func newUsedAPIKey(t *testing.T, db *database.DB, name string, permissions []models.Permission, instanceIDs []int) string {
	t.Helper()
	store := models.NewAPIKeyStore(db)
	raw, key, err := store.Create(t.Context(), name, permissions, instanceIDs)
	require.NoError(t, err)
	require.NoError(t, store.UpdateLastUsed(t.Context(), key.ID))
	return raw
}

func newTestDependencies(t *testing.T) *Dependencies {
	t.Helper()
	deps, _ := newTestDependenciesWithDB(t)
	return deps
}

func newTestDependenciesWithDB(t *testing.T) (*Dependencies, *database.DB) {
	t.Helper()

	sessionManager := scs.New()

	db := testdb.NewMigratedSQLite(t, "api-server")
	encryptionKey := []byte("01234567890123456789012345678901")
	dataDir := t.TempDir()

	authService := auth.NewService(db)
	_, err := authService.SetupUser(context.Background(), "test-user", "password123")
	if err != nil && !errors.Is(err, models.ErrUserAlreadyExists) {
		require.NoError(t, err)
	}

	instanceStore, err := models.NewInstanceStore(db, encryptionKey)
	require.NoError(t, err)
	clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, clientPool.Close()) })

	trackerIconService, err := trackericons.NewService(dataDir, "qui-test")
	require.NoError(t, err)
	peerClientIconService, err := peerclienticons.NewService(dataDir, "qui-test", nil)
	require.NoError(t, err)

	trackerCustomizationStore := models.NewTrackerCustomizationStore(db)
	syncManager := qbittorrent.NewSyncManager(clientPool, trackerCustomizationStore)
	notificationTargetStore := models.NewNotificationTargetStore(db)
	notificationService := notifications.NewService(notificationTargetStore, instanceStore, log.Logger)
	torznabIndexerStore, err := models.NewTorznabIndexerStore(db, encryptionKey)
	require.NoError(t, err)
	arrInstanceStore, err := models.NewArrInstanceStore(db, encryptionKey)
	require.NoError(t, err)
	discScanStore := models.NewDiscScanStore(db)
	systemNotices := systemnotice.New(nil)
	databaseShrink := dbshrink.New(db, systemNotices, nil)
	transferHistory := transferhistory.New(db, trackerCustomizationStore, systemNotices)
	t.Cleanup(func() { require.NoError(t, transferHistory.Shutdown(context.Background())) })
	jackettService := jackett.NewService(torznabIndexerStore)
	transfers, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	crossSeedStore, err := models.NewCrossSeedStore(db, encryptionKey)
	require.NoError(t, err)
	crossSeedService := crossseed.NewService(crossseed.Parts{
		Instances: instanceStore, Sync: syncManager, CrossSeedStore: crossSeedStore, RunHistory: runhistory.New(db, nil), Settings: crossSeedStore, Blocklist: models.NewCrossSeedBlocklistStore(db), Torznab: jackettService,
		ProgramRunner: externalprograms.NewService(models.NewExternalProgramStore(db), nil, nil), Notifier: notificationService, SystemNotices: systemNotices,
		MetadataCredsRevision: crossSeedStore.GetSeasonPackTVDBCredentialsUpdatedAt, MetadataCredentials: crossSeedStore.GetDecryptedSeasonPackTVDBCredentials,
		MetadataTransport: testutil.NoNetwork{}, HelperTorrents: transfers, Activity: activity.NopPublisher{},
	})
	backendPool := fsops.NewPool(instanceStore, local.NewBackend())
	transferService := transfer.NewService(t.Context(), transfer.Deps{
		Store:     transfers,
		Instances: instanceStore,
		Sync:      syncManager,
		Files:     backendPool,
		Groups:    crossSeedService,
		Config:    transfer.DefaultConfig(),
	})
	t.Cleanup(func() { require.NoError(t, transferService.Close(context.Background())) })
	shareService := share.NewService(share.Deps{
		Store:           share.NewStore(db),
		Settings:        share.NewSettingsStore(db),
		TrackerSettings: sharetracker.NewSettingsStore(db),
		Helpers:         transfers,
		Instances:       instanceStore,
		Sync:            syncManager,
		Peers:           peeraddress.New(instanceStore, syncManager),
		TrackerHost:     "127.0.0.1",
		Config:          share.DefaultConfig(),
	})
	t.Cleanup(shareService.Close)
	syncManager.SetHolds(transfers)
	syncManager.SetShareEnder(shareService)
	dirScanService := dirscan.NewService(
		dirscan.DefaultConfig(),
		models.NewDirScanStore(db),
		nil,
		syncManager,
		nil,
		nil,
		trackerCustomizationStore,
		nil,
		nil,
		nil,
	)

	problemReportStore, err := models.NewProblemReportStore(db, encryptionKey)
	require.NoError(t, err)
	scheduledDeletes, err := scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)

	return &Dependencies{
		ProblemReports: problemreport.NewService("http://brrbin.invalid", &http.Client{Transport: testutil.NoNetwork{}}, problemReportStore, problemreport.Sources{}),
		Config: &config.AppConfig{
			Config: &domain.Config{
				BaseURL: "/",
			},
		},
		Experimental:              experimental.New(nil),
		Version:                   "test",
		AuthService:               authService,
		SessionManager:            sessionManager,
		InstanceStore:             instanceStore,
		ClientAPIKeyStore:         models.NewClientAPIKeyStore(db),
		ExternalProgramStore:      models.NewExternalProgramStore(db),
		ClientPool:                clientPool,
		SyncManager:               syncManager,
		WebHandler:                &web.Handler{},
		LicenseService:            license.NewLicenseService(database.NewLicenseRepo(db), nil, dataDir),
		UpdateService:             &update.Service{},
		SelfUpdater:               update.NewUpdater(update.Config{}),
		TrackerIconService:        trackerIconService,
		PeerClientIconService:     peerClientIconService,
		BackupService:             backups.NewService(models.NewBackupStore(db), syncManager, backups.Config{}, notificationService),
		AutomationStore:           models.NewAutomationStore(db),
		AutomationActivityStore:   models.NewAutomationActivityStore(db),
		ScheduledDeletes:          scheduledDeletes,
		TrackerCustomizationStore: trackerCustomizationStore,
		DashboardSettingsStore:    models.NewDashboardSettingsStore(db),
		UpdateSettingsStore:       models.NewUpdateSettingsStore(db),
		MCPSettingsStore:          models.NewMCPSettingsStore(db),
		WhatsNewPromptStore:       models.NewWhatsNewPromptStore(db),
		ClientSettingsStore:       models.NewClientSettingsStore(db),
		ThemeSettingsStore:        models.NewThemeSettingsStore(db),
		FilterViewStore:           models.NewFilterViewStore(db),
		LogExclusionsStore:        models.NewLogExclusionsStore(db),
		NotificationTargetStore:   notificationTargetStore,
		NotificationService:       notificationService,
		DiscScanStore:             discScanStore,
		DiscScanService:           discscan.NewService(discScanStore),
		TransferHistory:           transferHistory,
		LiveSamples:               livesamples.New(clientPool),
		SystemNotices:             systemNotices,
		DatabaseShrink:            databaseShrink,
		DirScanService:            dirScanService,
		CrossSeedService:          crossSeedService,
		CrossSeedRoutes:           crossseedroute.NewService(models.NewCrossSeedRouteStore(db), instanceStore, clientPool, syncManager, nil),
		JackettService:            jackettService,
		TorznabIndexerStore:       torznabIndexerStore,
		ArrInstanceStore:          arrInstanceStore,
		ArrService:                arr.NewService(arrInstanceStore, models.NewArrIDCacheStore(db)),
		Transfers:                 transfers,
		TransferService:           transferService,
		ShareService:              shareService,
		BackendPool:               backendPool,
	}, db
}

func getClientPoolSyncEventSinks(t *testing.T, pool *qbittorrent.ClientPool) []qbittorrent.SyncEventSink {
	t.Helper()

	value := reflect.ValueOf(pool).Elem().FieldByName("syncEventSinks")
	if !value.IsValid() {
		t.Fatalf("client pool does not expose syncEventSinks field")
	}

	exposed := reflect.NewAt(value.Type(), unsafe.Pointer(value.UnsafeAddr())).Elem()
	sinks := make([]qbittorrent.SyncEventSink, exposed.Len())
	for i := range sinks {
		sink, ok := exposed.Index(i).Interface().(qbittorrent.SyncEventSink)
		require.True(t, ok, "unexpected sink type stored on client pool")
		sinks[i] = sink
	}
	return sinks
}

func TestOpenStopsWhenPortIsInUse(t *testing.T) {
	held, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	defer held.Close()

	s := &Server{
		logger: zerolog.Nop(),
		config: &config.AppConfig{Config: &domain.Config{
			Host: "localhost",
			Port: held.Addr().(*net.TCPAddr).Port,
		}},
	}
	err = s.open(nil)
	require.ErrorIs(t, err, errAddrInUse)
}

func TestHealthEndpointsSupportHead(t *testing.T) {
	server := NewServer(newTestDependencies(t))
	router, err := server.Handler()
	require.NoError(t, err)

	testServer := httptest.NewServer(router)
	t.Cleanup(testServer.Close)

	for _, path := range []string{"/health", "/healthz/readiness", "/healthz/liveness"} {
		t.Run(path, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodHead, testServer.URL+path, nil)
			require.NoError(t, err)
			res, err := testServer.Client().Do(req)
			require.NoError(t, err)
			defer res.Body.Close()

			body, err := io.ReadAll(res.Body)
			require.NoError(t, err)
			require.Equal(t, http.StatusOK, res.StatusCode)
			require.Equal(t, "application/json", res.Header.Get("Content-Type"))
			require.Empty(t, body)
		})
	}
}
