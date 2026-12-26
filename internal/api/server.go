// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"cmp"
	"compress/flate"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/CAFxX/httpcompression"
	httpgzip "github.com/CAFxX/httpcompression/contrib/klauspost/gzip"
	httpzstd "github.com/CAFxX/httpcompression/contrib/klauspost/zstd"
	"github.com/alexedwards/scs/v2"
	"github.com/go-chi/chi/v5"
	"github.com/klauspost/compress/zstd"
	"github.com/rs/cors"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/handlers"
	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/api/shape"
	"github.com/autobrr/qui/internal/api/sse"
	"github.com/autobrr/qui/internal/auth"
	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/config"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/mcp"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/proxy"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/services/automations"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/dbshrink"
	"github.com/autobrr/qui/internal/services/dirscan"
	"github.com/autobrr/qui/internal/services/discscan"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/license"
	"github.com/autobrr/qui/internal/services/livesamples"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/orphanscan"
	"github.com/autobrr/qui/internal/services/peerclienticons"
	"github.com/autobrr/qui/internal/services/problemreport"
	"github.com/autobrr/qui/internal/services/reannounce"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/services/share"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/services/trackericons"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/services/transferhistory"
	"github.com/autobrr/qui/internal/sshpool"
	"github.com/autobrr/qui/internal/update"
	"github.com/autobrr/qui/internal/web"
	"github.com/autobrr/qui/internal/web/swagger"
	"github.com/autobrr/qui/pkg/version"
	webfs "github.com/autobrr/qui/web"
)

type Server struct {
	server       *http.Server
	logger       zerolog.Logger
	config       *config.AppConfig
	experimental *experimental.Features
	version      string
	started      time.Time
	mcpCalls     *mcp.CallCeiling

	authService                      *auth.Service
	sessionManager                   *scs.SessionManager
	instanceStore                    *models.InstanceStore
	instanceReannounce               *models.InstanceReannounceStore
	reannounceCache                  *reannounce.SettingsCache
	reannounceService                *reannounce.Service
	clientAPIKeyStore                *models.ClientAPIKeyStore
	externalProgramStore             *models.ExternalProgramStore
	externalProgramService           *externalprograms.Service
	clientPool                       *qbittorrent.ClientPool
	syncManager                      *qbittorrent.SyncManager
	licenseService                   *license.Service
	updateService                    *update.Service
	updateAvailability               update.Availability
	restarter                        *update.Restarter
	selfUpdater                      *update.Updater
	trackerIconService               *trackericons.Service
	peerClientIconService            *peerclienticons.Service
	backupService                    *backups.Service
	streamManager                    *sse.StreamManager
	filesManager                     *filesmanager.Service
	crossSeedService                 *crossseed.Service
	jackettService                   *jackett.Service
	torznabIndexerStore              *models.TorznabIndexerStore
	automationStore                  *models.AutomationStore
	automationActivityStore          *models.AutomationActivityStore
	automationService                *automations.Service
	scheduledDeletes                 *scheduleddelete.Module
	trackerCustomizationStore        *models.TrackerCustomizationStore
	dashboardSettingsStore           *models.DashboardSettingsStore
	updateSettingsStore              *models.UpdateSettingsStore
	mcpSettingsStore                 *models.MCPSettingsStore
	whatsNewPromptStore              *models.WhatsNewPromptStore
	clientSettingsStore              *models.ClientSettingsStore
	themeSettingsStore               *models.ThemeSettingsStore
	filterViewStore                  *models.FilterViewStore
	logExclusionsStore               *models.LogExclusionsStore
	notificationTargetStore          *models.NotificationTargetStore
	notificationService              *notifications.Service
	instanceCrossSeedCompletionStore *models.InstanceCrossSeedCompletionStore
	seasonPackRunStore               *models.SeasonPackRunStore
	crossSeedRoutes                  *crossseedroute.Service
	orphanScanStore                  *models.OrphanScanStore
	orphanScanService                *orphanscan.Service
	discScanStore                    *models.DiscScanStore
	discScanService                  *discscan.Service
	transferHistory                  *transferhistory.Module
	transfers                        *transfer.Store
	transferService                  *transfer.Service
	shareService                     *share.Service
	liveSamples                      *livesamples.Recorder
	systemNotices                    *systemnotice.Module
	databaseShrink                   *dbshrink.Service
	problemReports                   *problemreport.Service
	backendPool                      *fsops.Pool
	sshPool                          *sshpool.Pool
	dirScanService                   *dirscan.Service
	arrInstanceStore                 *models.ArrInstanceStore
	arrService                       *arr.Service
	activityHub                      *activity.Hub
	stopping                         context.Context
}

type Dependencies struct {
	Config                           *config.AppConfig
	Experimental                     *experimental.Features
	Version                          string
	AuthService                      *auth.Service
	SessionManager                   *scs.SessionManager
	InstanceStore                    *models.InstanceStore
	InstanceReannounce               *models.InstanceReannounceStore
	ReannounceCache                  *reannounce.SettingsCache
	ReannounceService                *reannounce.Service
	ClientAPIKeyStore                *models.ClientAPIKeyStore
	ExternalProgramStore             *models.ExternalProgramStore
	ExternalProgramService           *externalprograms.Service
	ClientPool                       *qbittorrent.ClientPool
	SyncManager                      *qbittorrent.SyncManager
	WebHandler                       *web.Handler
	LicenseService                   *license.Service
	UpdateService                    *update.Service
	UpdateAvailability               update.Availability
	Restarter                        *update.Restarter
	SelfUpdater                      *update.Updater
	TrackerIconService               *trackericons.Service
	PeerClientIconService            *peerclienticons.Service
	BackupService                    *backups.Service
	FilesManager                     *filesmanager.Service
	CrossSeedService                 *crossseed.Service
	JackettService                   *jackett.Service
	TorznabIndexerStore              *models.TorznabIndexerStore
	AutomationStore                  *models.AutomationStore
	AutomationActivityStore          *models.AutomationActivityStore
	AutomationService                *automations.Service
	ScheduledDeletes                 *scheduleddelete.Module
	TrackerCustomizationStore        *models.TrackerCustomizationStore
	DashboardSettingsStore           *models.DashboardSettingsStore
	UpdateSettingsStore              *models.UpdateSettingsStore
	MCPSettingsStore                 *models.MCPSettingsStore
	WhatsNewPromptStore              *models.WhatsNewPromptStore
	ClientSettingsStore              *models.ClientSettingsStore
	ThemeSettingsStore               *models.ThemeSettingsStore
	FilterViewStore                  *models.FilterViewStore
	LogExclusionsStore               *models.LogExclusionsStore
	NotificationTargetStore          *models.NotificationTargetStore
	NotificationService              *notifications.Service
	InstanceCrossSeedCompletionStore *models.InstanceCrossSeedCompletionStore
	SeasonPackRunStore               *models.SeasonPackRunStore
	CrossSeedRoutes                  *crossseedroute.Service
	OrphanScanStore                  *models.OrphanScanStore
	OrphanScanService                *orphanscan.Service
	DiscScanStore                    *models.DiscScanStore
	DiscScanService                  *discscan.Service
	TransferHistory                  *transferhistory.Module
	LiveSamples                      *livesamples.Recorder
	SystemNotices                    *systemnotice.Module
	DatabaseShrink                   *dbshrink.Service
	ProblemReports                   *problemreport.Service
	StartedAt                        time.Time
	BackendPool                      *fsops.Pool
	SSHPool                          *sshpool.Pool
	DirScanService                   *dirscan.Service
	ArrInstanceStore                 *models.ArrInstanceStore
	ArrService                       *arr.Service
	ActivityHub                      *activity.Hub
	Transfers                        *transfer.Store
	TransferService                  *transfer.Service
	ShareService                     *share.Service
}

func NewServer(deps *Dependencies) *Server {
	streamManager := sse.NewStreamManager(deps.ClientPool, deps.SyncManager, deps.SyncManager, deps.InstanceStore)
	if deps.ClientPool != nil {
		deps.ClientPool.AddSyncEventSink(streamManager)
	}
	if deps.ActivityHub != nil {
		streamManager.SetActivityHub(deps.ActivityHub)
	}

	streamsCtx, stopStreams := context.WithCancel(context.Background())
	s := Server{
		server: &http.Server{
			ReadHeaderTimeout:            time.Second * 15,
			ReadTimeout:                  60 * time.Second,
			WriteTimeout:                 0,
			IdleTimeout:                  180 * time.Second,
			DisableGeneralOptionsHandler: len(deps.Config.Config.AllowedHosts) > 0,
		},
		logger:                           log.Logger.With().Str("module", "api").Logger(),
		config:                           deps.Config,
		experimental:                     deps.Experimental,
		version:                          deps.Version,
		started:                          cmp.Or(deps.StartedAt, time.Now()).UTC(),
		mcpCalls:                         mcp.NewCallCeiling(time.Now),
		authService:                      deps.AuthService,
		sessionManager:                   deps.SessionManager,
		instanceStore:                    deps.InstanceStore,
		instanceReannounce:               deps.InstanceReannounce,
		clientAPIKeyStore:                deps.ClientAPIKeyStore,
		externalProgramStore:             deps.ExternalProgramStore,
		externalProgramService:           deps.ExternalProgramService,
		reannounceCache:                  deps.ReannounceCache,
		clientPool:                       deps.ClientPool,
		syncManager:                      deps.SyncManager,
		licenseService:                   deps.LicenseService,
		updateService:                    deps.UpdateService,
		updateAvailability:               deps.UpdateAvailability,
		restarter:                        deps.Restarter,
		selfUpdater:                      deps.SelfUpdater,
		trackerIconService:               deps.TrackerIconService,
		peerClientIconService:            deps.PeerClientIconService,
		backupService:                    deps.BackupService,
		streamManager:                    streamManager,
		filesManager:                     deps.FilesManager,
		crossSeedService:                 deps.CrossSeedService,
		reannounceService:                deps.ReannounceService,
		jackettService:                   deps.JackettService,
		torznabIndexerStore:              deps.TorznabIndexerStore,
		automationStore:                  deps.AutomationStore,
		automationActivityStore:          deps.AutomationActivityStore,
		automationService:                deps.AutomationService,
		scheduledDeletes:                 deps.ScheduledDeletes,
		trackerCustomizationStore:        deps.TrackerCustomizationStore,
		dashboardSettingsStore:           deps.DashboardSettingsStore,
		updateSettingsStore:              deps.UpdateSettingsStore,
		mcpSettingsStore:                 deps.MCPSettingsStore,
		whatsNewPromptStore:              deps.WhatsNewPromptStore,
		clientSettingsStore:              deps.ClientSettingsStore,
		themeSettingsStore:               deps.ThemeSettingsStore,
		filterViewStore:                  deps.FilterViewStore,
		logExclusionsStore:               deps.LogExclusionsStore,
		notificationTargetStore:          deps.NotificationTargetStore,
		notificationService:              deps.NotificationService,
		instanceCrossSeedCompletionStore: deps.InstanceCrossSeedCompletionStore,
		seasonPackRunStore:               deps.SeasonPackRunStore,
		crossSeedRoutes:                  deps.CrossSeedRoutes,
		orphanScanStore:                  deps.OrphanScanStore,
		orphanScanService:                deps.OrphanScanService,
		discScanStore:                    deps.DiscScanStore,
		discScanService:                  deps.DiscScanService,
		transferHistory:                  deps.TransferHistory,
		liveSamples:                      deps.LiveSamples,
		systemNotices:                    deps.SystemNotices,
		databaseShrink:                   deps.DatabaseShrink,
		problemReports:                   deps.ProblemReports,
		backendPool:                      deps.BackendPool,
		sshPool:                          deps.SSHPool,
		dirScanService:                   deps.DirScanService,
		arrInstanceStore:                 deps.ArrInstanceStore,
		arrService:                       deps.ArrService,
		activityHub:                      deps.ActivityHub,
		transfers:                        deps.Transfers,
		transferService:                  deps.TransferService,
		shareService:                     deps.ShareService,
		stopping:                         streamsCtx,
	}
	s.server.RegisterOnShutdown(stopStreams)

	return &s
}

func (s *Server) transferRoutes(r chi.Router) {
	r.Route("/transfers", handlers.NewTransfersHandler(s.transferService, s.transfers, s.automationStore, s.syncManager).Routes)
	r.Route("/shares", handlers.NewSharesHandler(s.shareService).Routes)
}

func (s *Server) searchStreamRoute(r chi.Router, jackettHandler *handlers.JackettHandler) {
	if jackettHandler == nil {
		return
	}
	r.With(s.experimental.Require(experimental.SearchStream), middleware.Permissions(models.AreaIndexers).Read).Post("/torznab/search/stream", jackettHandler.SearchStream)
}

func (s *Server) newTorrentsHandler() *handlers.TorrentsHandler {
	torrentsHandler := handlers.NewTorrentsHandler(s.syncManager, s.jackettService, s.instanceStore, s.crossSeedService)
	torrentsHandler.SetInstallPaths(s.config)
	torrentsHandler.SetScheduledDeletes(s.scheduledDeletes)
	return torrentsHandler
}

func (s *Server) requireMCPSetting(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		settings, err := s.mcpSettingsStore.Get(r.Context())
		if err != nil {
			log.Error().Err(err).Msg("could not read the MCP settings, so the MCP endpoint answers 500")
			http.Error(w, "Failed to read the MCP settings", http.StatusInternalServerError)
			return
		}
		if !settings.Enabled {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) mcpHandler(api http.Handler) http.Handler {
	return mcp.NewHandler(s.stopping, api, s.version, s.mcpCalls, s.mcpSettingsStore)
}

func (s *Server) newProxyHandler() *proxy.Handler {
	return proxy.NewHandler(s.clientPool, s.clientAPIKeyStore, s.instanceStore, s.syncManager, s.reannounceCache, s.reannounceService, s.config.Config.BaseURL)
}

func (s *Server) ListenAndServeReady(ready chan<- struct{}) error {
	return s.open(ready)
}

func (s *Server) open(ready chan<- struct{}) error {
	addr := fmt.Sprintf("%s:%d", s.config.Config.Host, s.config.Config.Port)

	var lastErr error
	for _, proto := range []string{"tcp", "tcp4", "tcp6"} {
		err := s.tryToServe(addr, proto, ready)
		if err == nil {
			return nil
		}

		if errors.Is(err, http.ErrServerClosed) || errors.Is(err, errAddrInUse) {
			return err
		}

		s.logger.Error().Err(err).Str("addr", addr).Str("proto", proto).Msgf("Failed to start server")
		lastErr = err
	}

	return lastErr
}

func (s *Server) tryToServe(addr, protocol string, ready chan<- struct{}) error {
	//nolint:noctx // the listener outlives every request; a ListenConfig context would only bound the bind itself
	listener, err := net.Listen(protocol, addr)
	if err != nil {
		return err
	}

	host := listener.Addr().String()
	if strings.HasPrefix(host, "0.0.0.0:") || strings.HasPrefix(host, "[::]:") {
		host = strings.Replace(host, "0.0.0.0:", "localhost:", 1)
		host = strings.Replace(host, "[::]:", "localhost:", 1)
	}
	clickableURL := fmt.Sprintf("http://%s%s", host, s.config.Config.BaseURL)

	s.logger.Info().
		Str("protocol", protocol).
		Str("addr", listener.Addr().String()).
		Str("base_url", s.config.Config.BaseURL).
		Msgf("Starting API server - Open: %s", clickableURL)

	handler, err := s.Handler()
	if err != nil {
		listener.Close()
		return fmt.Errorf("build API router: %w", err)
	}

	s.server.Handler = handler

	if ready != nil {
		select {
		case ready <- struct{}{}:
		default:
		}
	}

	return s.server.Serve(listener)
}

func (s *Server) Shutdown(ctx context.Context) error {
	shutdownCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	if err := s.streamManager.Shutdown(shutdownCtx); err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
		s.logger.Warn().Err(err).Msg("failed to shut down stream manager cleanly")
	}

	return s.server.Shutdown(ctx)
}

var incompressibleContentTypes = []string{
	"application/zip",
	"application/gzip",
	"application/x-gzip",
	"application/zstd",
	"application/x-brotli",
	"application/x-xz",
	"application/x-bzip2",
	"application/octet-stream",
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/avif",
	"font/woff",
	"font/woff2",
}

func newCompressionMiddleware() (func(http.Handler) http.Handler, error) {
	zstdCompressor, err := httpzstd.New(
		zstd.WithWindowSize(1<<20),
		zstd.WithLowerEncoderMem(true),
		zstd.WithEncoderConcurrency(1),
	)
	if err != nil {
		return nil, err
	}
	gzipCompressor, err := httpgzip.New(httpgzip.Options{Level: 2})
	if err != nil {
		return nil, err
	}
	return httpcompression.Adapter(
		httpcompression.MinSize(1024),
		httpcompression.Compressor(httpzstd.Encoding, -50, zstdCompressor),
		httpcompression.Compressor(httpgzip.Encoding, -75, gzipCompressor),
		httpcompression.BrotliCompressionLevel(2),
		httpcompression.DeflateCompressionLevel(flate.DefaultCompression),
		httpcompression.ContentTypes(incompressibleContentTypes, true),
		httpcompression.Prefer(httpcompression.PreferServer),
	)
}

func (s *Server) Handler() (*chi.Mux, error) {
	s.config.PublishConfig()
	r := chi.NewRouter()
	allowedHosts, err := middleware.RequireAllowedHosts(s.config.Config.AllowedHosts)
	if err != nil {
		return nil, err
	}

	r.Use(middleware.RequestID)
	r.Use(middleware.Recoverer)
	r.Use(allowedHosts)
	r.Use(middleware.RequireAuthDisabledIPAllowlist(s.config.Config))
	r.Use(middleware.RealIP)

	compressor, err := newCompressionMiddleware()
	var compression chi.Middlewares
	if err != nil {
		log.Error().Err(err).Msg("Failed to create HTTP compression adapter")
	} else {
		compression = chi.Middlewares{compressor}
	}

	if len(s.config.Config.CORSAllowedOrigins) > 0 {
		corsMiddleware := cors.New(cors.Options{
			AllowCredentials: true,
			AllowedOrigins:   s.config.Config.CORSAllowedOrigins,
			AllowedMethods:   []string{"HEAD", "OPTIONS", "GET", "POST", "PUT", "PATCH", "DELETE"},
			AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-API-Key", "X-Requested-With"},
			MaxAge:           300,
			Debug:            false,
		})
		r.Use(corsMiddleware.Handler)
	}

	r.Use(s.sessionManager.LoadAndSave)

	healthHandler := handlers.NewHealthHandler()
	authHandler, err := handlers.NewAuthHandler(s.authService, s.sessionManager, s.config.Config, s.instanceStore, s.clientPool, s.syncManager)
	if err != nil {
		return nil, err
	}
	instancesHandler := handlers.NewInstancesHandler(s.instanceStore, s.instanceReannounce, s.reannounceCache, s.clientPool, s.syncManager, s.reannounceService, sshpool.NewDialer(s.instanceStore), s.sshPool)
	instancesHandler.SetOrphanScan(s.orphanScanService)
	instancesHandler.SetCrossSeedRoutes(s.crossSeedRoutes)
	instancesHandler.SetFilesystem(s.backendPool)
	torrentsHandler := s.newTorrentsHandler()
	preferencesHandler := handlers.NewPreferencesHandler(s.syncManager)
	clientAPIKeysHandler := handlers.NewClientAPIKeysHandler(s.clientAPIKeyStore, s.instanceStore, s.config.Config.BaseURL)
	externalProgramsHandler := handlers.NewExternalProgramsHandler(s.externalProgramStore, s.externalProgramService, s.syncManager, s.automationStore)
	arrHandler := handlers.NewArrHandler(s.arrInstanceStore, s.arrService)
	versionHandler := handlers.NewVersionHandler(s.updateService, s.whatsNewPromptStore, s.version, s.updateAvailability)
	systemHandler := handlers.NewSystemHandler(s.updateAvailability, s.restarter, s.selfUpdater)
	applicationHandler := handlers.NewApplicationHandler(s.config, s.experimental, s.problemReports, s.started)
	qbittorrentInfoHandler := handlers.NewQBittorrentInfoHandler(s.clientPool)
	backupsHandler := handlers.NewBackupsHandler(s.backupService)
	trackerIconHandler := handlers.NewTrackerIconHandler(s.trackerIconService)
	peerClientIconHandler := handlers.NewPeerClientIconHandler(s.peerClientIconService)
	proxyHandler := s.newProxyHandler()
	licenseHandler := handlers.NewLicenseHandler(s.licenseService)
	themesHandler := handlers.NewThemesHandler(s.config, s.licenseService, s.themeSettingsStore, func(ctx context.Context) bool {
		return s.config.Config.Live().IsAuthDisabled() || s.sessionManager.GetBool(ctx, "authenticated")
	}, s.activityHub)
	crossSeedHandler := handlers.NewCrossSeedHandler(
		s.crossSeedService,
		s.instanceCrossSeedCompletionStore,
		s.instanceStore,
		s.seasonPackRunStore,
		s.crossSeedRoutes,
		s.syncManager,
	)
	automationsHandler := handlers.NewAutomationHandler(s.automationStore, s.automationActivityStore, s.instanceStore, s.externalProgramStore, s.automationService)
	automationsHandler.SetCrossSeedRoutes(s.crossSeedRoutes)
	orphanScanHandler := handlers.NewOrphanScanHandler(s.orphanScanStore, s.instanceStore, s.orphanScanService)
	discScanHandler := handlers.NewDiscScanHandler(s.discScanService, s.discScanStore, s.syncManager, s.backendPool)
	transferHistoryHandler := handlers.NewTransferHistoryHandler(s.transferHistory)
	liveSamplesHandler := handlers.NewLiveSamplesHandler(s.liveSamples)
	systemNoticeHandler := handlers.NewSystemNoticeHandler(s.systemNotices)
	databaseShrinkHandler := handlers.NewDatabaseShrinkHandler(s.databaseShrink)
	trackerGroupsHandler := handlers.NewTrackerGroupsHandler(s.syncManager, s.trackerCustomizationStore)
	var dirScanHandler *handlers.DirScanHandler
	if s.dirScanService != nil {
		dirScanHandler = handlers.NewDirScanHandler(s.dirScanService, s.instanceStore)
	}
	trackerCustomizationHandler := handlers.NewTrackerCustomizationHandler(s.trackerCustomizationStore, s.syncManager.InvalidateTrackerDisplayNameCache)
	rssHandler := handlers.NewRSSHandler(s.syncManager)
	rssSSEHandler := handlers.NewRSSSSEHandler(s.syncManager, s.stopping.Done())
	dashboardSettingsHandler := handlers.NewDashboardSettingsHandler(s.dashboardSettingsStore)
	mcpSettingsHandler := handlers.NewMCPSettingsHandler(s.mcpSettingsStore)
	navStatusHandler := handlers.NewNavStatusHandler(s.backupService, s.automationActivityStore)
	updateChannelHandler := handlers.NewUpdateChannelHandler(s.updateSettingsStore, s.updateService, version.ChannelOf(s.version))
	clientSettingsHandler := handlers.NewClientSettingsHandler(s.clientSettingsStore, s.activityHub)
	filterViewHandler := handlers.NewFilterViewHandler(s.filterViewStore)
	logExclusionsHandler := handlers.NewLogExclusionsHandler(s.logExclusionsStore)
	logsHandler := handlers.NewLogsHandler(s.config, s.stopping.Done())
	notificationsHandler := handlers.NewNotificationsHandler(s.notificationTargetStore, s.notificationService)

	var jackettHandler *handlers.JackettHandler
	if s.jackettService != nil && s.torznabIndexerStore != nil {
		jackettHandler = handlers.NewJackettHandler(s.jackettService, s.torznabIndexerStore)
	}

	apiRouter := chi.NewRouter()

	apiRouter.Group(func(r chi.Router) {
		r.Use(middleware.Logger(s.logger))

		r.Use(middleware.RequireSetup(s.authService, s.config.Config))

		authMiddleware := middleware.IsAuthenticated(s.authService, s.sessionManager, s.config.Config)
		browserOnly := middleware.BrowserOnly
		requireInstance := middleware.RequireInstance
		allInstances := middleware.AllInstances
		instances := middleware.Permissions(models.AreaInstances)
		torrents := middleware.Permissions(models.AreaTorrents)
		dirScan := middleware.Permissions(models.AreaDirScan)
		automations := middleware.Permissions(models.AreaAutomations)
		rss := middleware.Permissions(models.AreaRSS)
		backups := middleware.Permissions(models.AreaBackups)
		orphanScan := middleware.Permissions(models.AreaOrphanScan)
		externalPrograms := middleware.Permissions(models.AreaExternalPrograms)
		arr := middleware.Permissions(models.AreaArr)
		notifications := middleware.Permissions(models.AreaNotifications)
		settings := middleware.Permissions(models.AreaSettings)
		logs := middleware.Permissions(models.AreaLogs)
		system := middleware.Permissions(models.AreaSystem)
		r.With(authMiddleware).Group(func(r chi.Router) {
			r.With(requireInstance, torrents.Read).Get("/instances/{instanceID}/torrents/{hash}/files/{fileIndex}/download", torrentsHandler.DownloadTorrentContentFile)

			r.Get("/stream", s.streamManager.Serve)
			r.With(logs.Read).Get("/logs/stream", logsHandler.StreamLogs)
			r.With(requireInstance, rss.Read).Get("/instances/{instanceID}/rss/events", rssSSEHandler.HandleSSE)
			s.searchStreamRoute(r, jackettHandler)
		})

		r = r.With(compression...)

		r.Route("/auth", func(r chi.Router) {
			r.Use(middleware.ThrottleBacklog(1, 1, time.Second))

			r.Post("/setup", authHandler.Setup)
			r.Post("/login", authHandler.Login)
			r.Get("/check-setup", authHandler.CheckSetupRequired)
			r.Get("/validate", authHandler.Validate)
			r.Method(http.MethodGet, "/pair", handlers.Stated(authHandler.GetPairingStatus))
			r.Method(http.MethodPost, "/pair/exchange", handlers.Stated(authHandler.ExchangePairing))

			if s.config.Config.OIDCEnabled && authHandler.GetOIDCHandler() != nil {
				r.Route("/oidc", authHandler.GetOIDCHandler().Routes)
			}
		})

		r.Get("/themes", themesHandler.ListThemes)
		r.Get("/themes/settings", themesHandler.GetThemeSettings)

		apiKeyQueryMiddleware := middleware.APIKeyFromQuery("apikey")

		crossSeedHandler.Routes(r, chi.Chain(authMiddleware, allInstances).Handler, apiKeyQueryMiddleware)

		if dirScanHandler != nil {
			r.Route("/dir-scan/webhook", func(r chi.Router) {
				r.With(apiKeyQueryMiddleware, authMiddleware, allInstances, dirScan.Run).Post("/scan", dirScanHandler.WebhookTriggerScan)
			})
		}

		r.With(s.requireMCPSetting, authMiddleware, middleware.APIKeyOnly(s.config.Config)).
			Post("/mcp", s.mcpHandler(apiRouter).ServeHTTP)

		r.Group(func(r chi.Router) {
			r.Use(authMiddleware)

			r.Get("/tracker-icons", trackerIconHandler.GetTrackerIcons)
			r.Get("/peer-client-icons/{name}", peerClientIconHandler.GetPeerClientIcon)
			r.Post("/stream/subscriptions", s.streamManager.ChangeSubscriptions)

			r.With(browserOnly).Post("/auth/logout", authHandler.Logout)
			r.Get("/auth/me", authHandler.GetCurrentUser)
			r.With(browserOnly).Put("/auth/change-password", authHandler.ChangePassword)
			r.With(browserOnly).Method(http.MethodPost, "/auth/pair/approve", handlers.Stated(authHandler.ApprovePairing))

			r.With(browserOnly).Route("/license", licenseHandler.Routes)

			r.Get("/themes/custom", themesHandler.ListCustomThemes)
			r.With(settings.Write).Post("/themes/custom", themesHandler.CreateCustomTheme)
			r.With(settings.Write).Put("/themes/custom/{id}", themesHandler.ReplaceCustomTheme)
			r.With(settings.Write).Delete("/themes/custom/{id}", themesHandler.DeleteCustomTheme)

			r.With(settings.Write).Put("/themes/settings", themesHandler.UpdateThemeSettings)
			r.With(settings.Write).Delete("/themes/settings", themesHandler.DeleteThemeSettings)

			r.With(settings.Read).Get("/client-settings", clientSettingsHandler.GetClientSettings)
			r.With(settings.Write).Put("/client-settings", clientSettingsHandler.UpdateClientSettings)

			if jackettHandler != nil {
				jackettHandler.Routes(r)
			}

			r.Route("/api-keys", func(r chi.Router) {
				r.Use(browserOnly)
				r.Get("/", authHandler.ListAPIKeys)
				r.Post("/", authHandler.CreateAPIKey)
				r.Put("/{id}", authHandler.UpdateAPIKey)
				r.Delete("/{id}", authHandler.DeleteAPIKey)
			})

			r.Route("/client-api-keys", func(r chi.Router) {
				r.Use(browserOnly)
				r.Get("/", clientAPIKeysHandler.ListClientAPIKeys)
				r.Post("/", clientAPIKeysHandler.CreateClientAPIKey)
				r.Delete("/{id}", clientAPIKeysHandler.DeleteClientAPIKey)
			})

			r.Route("/external-programs", func(r chi.Router) {
				r.With(externalPrograms.Read).Get("/", externalProgramsHandler.ListExternalPrograms)
				r.With(browserOnly).Post("/", externalProgramsHandler.CreateExternalProgram)
				r.With(browserOnly).Put("/{id}", externalProgramsHandler.UpdateExternalProgram)
				r.With(browserOnly).Delete("/{id}", externalProgramsHandler.DeleteExternalProgram)
				r.With(externalPrograms.Run).Post("/execute", externalProgramsHandler.ExecuteExternalProgram)
			})

			r.Route("/notifications", func(r chi.Router) {
				r.With(notifications.Read).Get("/events", notificationsHandler.ListEvents)
				r.With(notifications.Read).Get("/targets", notificationsHandler.ListTargets)
				r.With(notifications.Write).Post("/targets", notificationsHandler.CreateTarget)
				r.With(notifications.Write).Put("/targets/{id}", notificationsHandler.UpdateTarget)
				r.With(notifications.Write).Delete("/targets/{id}", notificationsHandler.DeleteTarget)
				r.With(notifications.Write).Post("/targets/{id}/test", notificationsHandler.TestTarget)
			})

			r.Route("/arr", func(r chi.Router) {
				r.With(arr.Read).Get("/instances", arrHandler.ListInstances)
				r.With(arr.Write).Post("/instances", arrHandler.CreateInstance)
				r.With(arr.Read).Get("/instances/{id}", arrHandler.GetInstance)
				r.With(arr.Write).Put("/instances/{id}", arrHandler.UpdateInstance)
				r.With(arr.Write).Delete("/instances/{id}", arrHandler.DeleteInstance)
				r.With(arr.Write).Post("/instances/{id}/test", arrHandler.TestInstance)
				r.With(arr.Write).Post("/test", arrHandler.TestConnection)
				r.With(arr.Read).Post("/resolve", arrHandler.Resolve)
			})

			r.Route("/tracker-customizations", func(r chi.Router) {
				r.With(settings.Read).Method(http.MethodGet, "/", shape.Undescribed(trackerCustomizationHandler.List))
				r.With(settings.Write).Method(http.MethodPost, "/", shape.Undescribed(trackerCustomizationHandler.Create))
				r.With(settings.Write).Method(http.MethodPut, "/{id}", shape.Undescribed(trackerCustomizationHandler.Update))
				r.With(settings.Write).Method(http.MethodDelete, "/{id}", shape.Undescribed(trackerCustomizationHandler.Delete))
			})

			r.With(settings.Read).Method(http.MethodGet, "/dashboard-settings", shape.Undescribed(dashboardSettingsHandler.Get))
			r.With(settings.Write).Method(http.MethodPut, "/dashboard-settings", shape.Undescribed(dashboardSettingsHandler.Update))

			r.Route("/filter-views", func(r chi.Router) {
				r.With(settings.Read).Get("/", filterViewHandler.List)
				r.With(settings.Write).Post("/", filterViewHandler.Create)
				r.With(settings.Write).Put("/{id}", filterViewHandler.Update)
				r.With(settings.Write).Delete("/{id}", filterViewHandler.Delete)
			})

			r.With(logs.Read).Get("/log-exclusions", logExclusionsHandler.Get)
			r.With(logs.Write).Put("/log-exclusions", logExclusionsHandler.Update)

			logsHandler.Routes(r)

			r.Get("/version", versionHandler.GetVersion)
			r.Get("/version/latest", versionHandler.GetLatestVersion)
			r.Get("/version/whats-new", versionHandler.GetWhatsNew)
			r.With(settings.Write).Delete("/version/whats-new/prompt", versionHandler.DismissWhatsNewPrompt)
			r.With(settings.Read).Get("/update-channel", updateChannelHandler.Get)
			r.With(settings.Write).Put("/update-channel", updateChannelHandler.Update)
			r.With(settings.Read).Get("/mcp-settings", mcpSettingsHandler.Get)
			r.With(browserOnly).Put("/mcp-settings", mcpSettingsHandler.Update)
			r.With(system.Read).Get("/system-notices", systemNoticeHandler.List)
			r.With(settings.Write).Delete("/system-notices/{kind}", systemNoticeHandler.Dismiss)
			r.With(system.Read).Get("/application/info", applicationHandler.GetInfo)
			r.With(browserOnly).Get("/nav-status", navStatusHandler.Get)
			r.With(browserOnly).Post("/system/restart", systemHandler.Restart)
			r.With(system.Read).Get("/system/update", systemHandler.UpdateStatus)
			r.With(browserOnly).Post("/system/update", systemHandler.Update)

			r.Route("/automations/global", func(r chi.Router) {
				r.Use(allInstances)
				r.With(automations.Read).Get("/", automationsHandler.ListGlobal)
				r.With(automations.Read).Get("/instances", automationsHandler.GlobalInstances)
				r.With(automations.Write).Post("/", automationsHandler.CreateGlobal)
				r.With(automations.Write).Put("/order", automationsHandler.ReorderGlobal)
				r.With(automations.Run).Post("/dry-run", automationsHandler.DryRunGlobal)
				r.With(automations.Read).Post("/preview", automationsHandler.PreviewGlobal)
				r.With(automations.Read).Post("/check", automationsHandler.CheckGlobal)
				r.With(automations.Write).Post("/move", automationsHandler.MoveToGlobal)
				r.With(automations.Write).Put("/{ruleID}", automationsHandler.UpdateGlobal)
				r.With(automations.Write).Delete("/{ruleID}", automationsHandler.DeleteGlobal)
				r.With(automations.Run).Post("/{ruleID}/apply", automationsHandler.ApplyGlobalRuleNow)
			})

			r.Route("/instances", func(r chi.Router) {
				r.With(instances.Read).Get("/", instancesHandler.ListInstances)
				r.With(instances.Write).Post("/", instancesHandler.CreateInstance)
				r.With(allInstances, instances.Write).Put("/order", instancesHandler.UpdateInstanceOrder)

				r.Route("/{instanceID}", func(r chi.Router) {
					r.Use(requireInstance)
					r.With(instances.Write).Put("/status", instancesHandler.UpdateInstanceStatus)
					r.With(instances.Write).Put("/", instancesHandler.UpdateInstance)
					r.With(instances.Write).Delete("/", instancesHandler.DeleteInstance)
					r.With(instances.Write).Post("/test", instancesHandler.TestConnection)
					r.With(torrents.Read).Get("/mediainfo", torrentsHandler.GetContentPathMediaInfo)

					r.With(browserOnly).Put("/ssh-credentials", instancesHandler.UpdateSSHCredentials)
					r.With(browserOnly).Delete("/ssh-credentials", instancesHandler.DeleteSSHCredentials)
					r.With(browserOnly).Post("/ssh-test", instancesHandler.TestSSHConnection)
					r.With(browserOnly).Post("/ssh-host-key", instancesHandler.ConfirmSSHHostKey)
					r.With(browserOnly).Post("/ssh-host-key/replace", instancesHandler.ReplaceSSHHostKey)

					r.Route("/torrents", func(r chi.Router) {
						r.With(torrents.Read).Get("/", torrentsHandler.ListTorrents)
						r.With(torrents.Write).Post("/", torrentsHandler.AddTorrent)
						r.With(torrents.Read).Post("/check-duplicates", torrentsHandler.CheckDuplicates)
						r.With(torrents.Write).Post("/bulk-action", torrentsHandler.BulkAction)
						r.With(allInstances, torrents.Read).Post("/delete-cross-seeds", torrentsHandler.GetDeleteCrossSeeds)
						r.With(allInstances, torrents.Read).Post("/unregistered-warning", torrentsHandler.GetUnregisteredDeleteWarning)
						r.With(torrents.Write).Post("/add-peers", torrentsHandler.AddPeers)
						r.With(torrents.Write).Post("/ban-peers", torrentsHandler.BanPeers)
						r.With(torrents.Read).Post("/field", torrentsHandler.GetTorrentField)

						r.Route("/{hash}", func(r chi.Router) {
							r.With(torrents.Write).Get("/export", torrentsHandler.ExportTorrent)
							r.With(torrents.Read).Get("/properties", torrentsHandler.GetTorrentProperties)
							r.With(torrents.Read).Get("/trackers", torrentsHandler.GetTorrentTrackers)
							r.With(torrents.Write).Put("/trackers", torrentsHandler.EditTorrentTracker)
							r.With(torrents.Write).Post("/trackers", torrentsHandler.AddTorrentTrackers)
							r.With(torrents.Write).Delete("/trackers", torrentsHandler.RemoveTorrentTrackers)
							r.With(torrents.Read).Get("/peers", torrentsHandler.GetTorrentPeers)
							r.With(torrents.Read).Get("/webseeds", torrentsHandler.GetTorrentWebSeeds)
							r.With(torrents.Read).Get("/pieces", torrentsHandler.GetTorrentPieceStates)
							r.With(torrents.Read).Get("/files", torrentsHandler.GetTorrentFiles)
							r.With(torrents.Write).Put("/files", torrentsHandler.SetTorrentFilePriority)
							r.With(torrents.Write).Put("/rename", torrentsHandler.RenameTorrent)
							r.With(torrents.Write).Put("/rename-file", torrentsHandler.RenameTorrentFile)
							r.With(torrents.Write).Put("/rename-folder", torrentsHandler.RenameTorrentFolder)
							r.With(torrents.Read).Get("/files/{fileIndex}/mediainfo", torrentsHandler.GetTorrentFileMediaInfo)
							r.With(torrents.Read).Get("/disc-scans", discScanHandler.ListForTorrent)
							r.With(torrents.Write).Post("/disc-scans", discScanHandler.Start)
						})
					})

					r.Route("/disc-scans/{runID}", func(r chi.Router) {
						r.With(torrents.Read).Get("/", discScanHandler.Get)
						r.With(torrents.Write).Post("/cancel", discScanHandler.Cancel)
					})

					r.With(instances.Read).Get("/capabilities", instancesHandler.GetInstanceCapabilities)
					r.With(instances.Read).Get("/transfer-info", instancesHandler.GetTransferInfo)
					r.With(instances.Read).Get("/free-space", instancesHandler.GetFreeSpaceAtPath)
					r.With(instances.Read).Get("/disk", instancesHandler.GetDisk)
					r.With(instances.Read).Get("/reannounce/activity", instancesHandler.GetReannounceActivity)
					r.With(instances.Read).Get("/reannounce/candidates", instancesHandler.GetReannounceCandidates)

					r.Route("/torrent-creator", func(r chi.Router) {
						r.With(torrents.Write).Post("/", torrentsHandler.CreateTorrent)
						r.With(torrents.Read).Get("/status", torrentsHandler.GetTorrentCreationStatus)
						r.With(torrents.Read).Get("/count", torrentsHandler.GetActiveTaskCount)
						r.With(torrents.Write).Get("/{taskID}/file", torrentsHandler.DownloadTorrentCreationFile)
						r.With(torrents.Write).Delete("/{taskID}", torrentsHandler.DeleteTorrentCreationTask)
					})

					r.With(torrents.Read).Get("/categories", torrentsHandler.GetCategories)
					r.With(torrents.Write).Post("/categories", torrentsHandler.CreateCategory)
					r.With(torrents.Write).Put("/categories", torrentsHandler.EditCategory)
					r.With(torrents.Write).Delete("/categories", torrentsHandler.RemoveCategories)

					r.With(torrents.Read).Get("/tags", torrentsHandler.GetTags)
					r.With(torrents.Write).Post("/tags", torrentsHandler.CreateTags)
					r.With(torrents.Write).Delete("/tags", torrentsHandler.DeleteTags)

					r.With(torrents.Read).Get("/trackers", torrentsHandler.GetActiveTrackers)
					r.With(torrents.Read).Method(http.MethodGet, "/trackers/urls", handlers.Stated(torrentsHandler.GetTrackerURLs))

					r.With(torrents.Read).Get("/transfer-history", transferHistoryHandler.Transfer)
					r.With(torrents.Read).Get("/transfer-history/library", transferHistoryHandler.Library)
					r.With(torrents.Read).Get("/transfer-history/deletes", transferHistoryHandler.Deletes)
					r.With(torrents.Read).Get("/tracker-groups", trackerGroupsHandler.List)

					r.Route("/automations", func(r chi.Router) {
						r.With(automations.Read).Get("/", automationsHandler.List)
						r.With(automations.Write).Post("/", automationsHandler.Create)
						r.With(automations.Write).Method(http.MethodPut, "/order", shape.Undescribed(automationsHandler.Reorder))
						r.With(automations.Run).Method(http.MethodPost, "/apply", shape.Undescribed(automationsHandler.ApplyNow))
						r.With(automations.Run).Post("/dry-run", automationsHandler.DryRunNow)
						r.With(automations.Read).Post("/preview", automationsHandler.PreviewDeleteRule)
						r.With(automations.Read).Method(http.MethodPost, "/validate-regex", shape.Undescribed(automationsHandler.ValidateRegex))
						r.With(automations.Read).Get("/activity", automationsHandler.ListActivity)
						r.With(automations.Read).Get("/pending-deletes", automationsHandler.ListPendingDeletes)
						r.With(automations.Read).Method(http.MethodGet, "/activity/{activityId}", shape.Undescribed(automationsHandler.GetActivityRun))
						r.With(automations.Write).Method(http.MethodDelete, "/activity", shape.Undescribed(automationsHandler.DeleteActivity))

						r.Route("/{ruleID}", func(r chi.Router) {
							r.With(automations.Write).Put("/", automationsHandler.Update)
							r.With(automations.Write).Method(http.MethodDelete, "/", shape.Undescribed(automationsHandler.Delete))
							r.With(automations.Run).Post("/apply", automationsHandler.ApplyRuleNow)
						})
					})

					r.Route("/rss", func(r chi.Router) {
						rssHandler.Routes(r)
					})

					r.With(instances.Read).Get("/preferences", preferencesHandler.GetPreferences)
					r.With(instances.Write).Patch("/preferences", preferencesHandler.UpdatePreferences)
					r.With(instances.Write).Post("/preferences/test-email", preferencesHandler.SendTestEmail)
					r.With(instances.Read).Get("/network-binding", preferencesHandler.GetNetworkBinding)

					r.With(instances.Read).Get("/alternative-speed-limits", preferencesHandler.GetAlternativeSpeedLimitsMode)
					r.With(instances.Write).Post("/alternative-speed-limits/toggle", preferencesHandler.ToggleAlternativeSpeedLimits)

					r.With(instances.Read).Get("/app-info", qbittorrentInfoHandler.GetQBittorrentAppInfo)

					r.With(instances.Read).Get("/getDirectoryContent", torrentsHandler.GetDirectoryContent)

					r.Route("/backups", func(r chi.Router) {
						r.With(backups.Read).Method(http.MethodGet, "/settings", shape.Undescribed(backupsHandler.GetSettings))
						r.With(backups.Write).Method(http.MethodPut, "/settings", shape.Undescribed(backupsHandler.UpdateSettings))
						r.With(backups.Write).Post("/import", backupsHandler.ImportManifest)
						r.With(backups.Run).Method(http.MethodPost, "/run", shape.Undescribed(backupsHandler.TriggerBackup))
						r.With(backups.Read).Method(http.MethodGet, "/runs", shape.Undescribed(backupsHandler.ListRuns))
						r.With(backups.Write).Method(http.MethodDelete, "/runs", shape.Undescribed(backupsHandler.DeleteAllRuns))
						r.With(backups.Read).Method(http.MethodGet, "/runs/{runID}/manifest", shape.Undescribed(backupsHandler.GetManifest))
						r.With(backups.Write).Get("/runs/{runID}/download", backupsHandler.DownloadRun)
						r.With(backups.Read).Post("/runs/{runID}/restore/preview", backupsHandler.PreviewRestore)
						r.With(backups.Write).Post("/runs/{runID}/restore", backupsHandler.ExecuteRestore)
						r.With(backups.Write).Get("/runs/{runID}/items/{torrentHash}/download", backupsHandler.DownloadTorrentBlob)
						r.With(backups.Write).Method(http.MethodDelete, "/runs/{runID}", shape.Undescribed(backupsHandler.DeleteRun))
					})

					r.Route("/orphan-scan", func(r chi.Router) {
						r.With(orphanScan.Read).Method(http.MethodGet, "/settings", handlers.Stated(orphanScanHandler.GetSettings))
						r.With(orphanScan.Write).Method(http.MethodPut, "/settings", handlers.Stated(orphanScanHandler.UpdateSettings))
						r.With(orphanScan.Run).Method(http.MethodPost, "/scan", handlers.Stated(orphanScanHandler.TriggerScan))
						r.With(orphanScan.Read).Method(http.MethodGet, "/runs", handlers.Stated(orphanScanHandler.ListRuns))
						r.Route("/runs/{runID}", func(r chi.Router) {
							r.With(orphanScan.Read).Method(http.MethodGet, "/", handlers.Stated(orphanScanHandler.GetRun))
							r.With(orphanScan.Write).Method(http.MethodPost, "/confirm", handlers.Stated(orphanScanHandler.ConfirmDeletion))
							r.With(orphanScan.Run).Method(http.MethodDelete, "/", handlers.Stated(orphanScanHandler.CancelRun))
						})
					})
				})
			})

			if dirScanHandler != nil {
				r.Route("/dir-scan", func(r chi.Router) {
					r.Use(allInstances)
					r.With(dirScan.Read).Get("/settings", dirScanHandler.GetSettings)
					r.With(dirScan.Write).Patch("/settings", dirScanHandler.UpdateSettings)
					r.Route("/directories", func(r chi.Router) {
						r.With(dirScan.Read).Get("/", dirScanHandler.ListDirectories)
						r.With(dirScan.Write).Post("/", dirScanHandler.CreateDirectory)
						r.Route("/{directoryID}", func(r chi.Router) {
							r.With(dirScan.Read).Get("/", dirScanHandler.GetDirectory)
							r.With(dirScan.Write).Patch("/", dirScanHandler.UpdateDirectory)
							r.With(dirScan.Write).Delete("/", dirScanHandler.DeleteDirectory)
							r.With(dirScan.Write).Post("/reset-files", dirScanHandler.ResetFiles)
							r.With(dirScan.Write).Post("/requeue-no-match", dirScanHandler.RequeueNoMatch)
							r.With(dirScan.Run).Post("/scan", dirScanHandler.TriggerScan)
							r.With(dirScan.Run).Delete("/scan", dirScanHandler.CancelScan)
							r.With(dirScan.Read).Get("/status", dirScanHandler.GetStatus)
							r.With(dirScan.Read).Get("/runs", dirScanHandler.ListRuns)
							r.With(dirScan.Read).Get("/runs/{runID}/injections", dirScanHandler.ListRunInjections)
							r.With(dirScan.Read).Get("/files", dirScanHandler.ListFiles)
						})
					})
				})
			}

			r.Route("/torrents", func(r chi.Router) {
				r.With(allInstances, torrents.Read).Get("/cross-instance", torrentsHandler.ListCrossInstanceTorrents)
				r.With(allInstances, torrents.Write).Post("/export", torrentsHandler.ExportTorrentArchive)
			})

			r.With(allInstances, instances.Read).Get("/live-samples", liveSamplesHandler.List)
			r.With(allInstances, torrents.Read).Get("/transfer-history/status", transferHistoryHandler.Status)
			r.With(allInstances, settings.Write).Put("/transfer-history/settings", transferHistoryHandler.UpdateSettings)
			r.With(allInstances, settings.Write).Delete("/transfer-history", transferHistoryHandler.DeleteHistory)
			r.With(allInstances, settings.Read).Get("/database/shrink", databaseShrinkHandler.Status)
			r.With(browserOnly).Post("/database/shrink", databaseShrinkHandler.Request)
			r.With(allInstances, settings.Write).Delete("/database/shrink/result", databaseShrinkHandler.DismissResult)
			s.transferRoutes(r.With(browserOnly))

			r.Route("/problem-reports", func(r chi.Router) {
				r.Use(s.experimental.Require(experimental.ProblemReports), browserOnly)
				problemReportHandler := handlers.NewProblemReportHandler(s.problemReports)
				r.Get("/", problemReportHandler.SentReports)
				r.Delete("/{id}", problemReportHandler.Delete)
				r.Get("/sender", problemReportHandler.Sender)
				r.Delete("/sign-in", problemReportHandler.SignOut)
				r.Put("/enabled", problemReportHandler.SetEnabled)
				r.Group(func(r chi.Router) {
					r.Use(problemReportHandler.RequireReportsOn)
					r.Get("/facts", problemReportHandler.Facts)
					r.Post("/", problemReportHandler.Send)
					r.Post("/sign-in", problemReportHandler.StartSignIn)
					r.Get("/sign-in", problemReportHandler.SignInState)
				})
			})
		})
	})

	compressed := r.With(compression...)
	proxyHandler.Routes(compressed.With(middleware.Logger(s.logger)))

	swaggerHandler, err := swagger.NewHandler(s.config.Config.BaseURL)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to initialize Swagger UI")
	} else if swaggerHandler != nil {
		swaggerHandler.RegisterRoutes(compressed)
	}

	baseURL := s.config.Config.BaseURL
	if baseURL == "" {
		baseURL = "/"
	}

	compressed.Get("/health", healthHandler.HandleHealth)
	compressed.Head("/health", healthHandler.HandleHealth)
	compressed.Get("/healthz/readiness", healthHandler.HandleReady)
	compressed.Head("/healthz/readiness", healthHandler.HandleReady)
	compressed.Get("/healthz/liveness", healthHandler.HandleLiveness)
	compressed.Head("/healthz/liveness", healthHandler.HandleLiveness)

	apiMount := "/api"
	if baseURL != "/" {
		apiMount = strings.TrimSuffix(baseURL, "/") + "/api"
	}
	r.Mount(apiMount, apiRouter)

	webHandler := web.NewHandler(s.version, s.config.Config.BaseURL, webfs.DistDirFS)

	if baseURL != "/" {
		trimmedBaseURL := strings.TrimSuffix(baseURL, "/")
		if trimmedBaseURL == "" {
			trimmedBaseURL = "/"
		}

		compressed.Route(trimmedBaseURL, func(sub chi.Router) {
			webHandler.RegisterRoutes(sub)
		})
	} else {
		webHandler.RegisterRoutes(compressed)
	}

	if baseURL != "/" {
		compressed.Get("/", func(w http.ResponseWriter, request *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("Must use baseUrl: " + baseURL + " instead of /"))
		})
	}

	return r, nil
}
