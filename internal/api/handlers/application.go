// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/buildinfo"
	"github.com/autobrr/qui/internal/config"
	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/experimental"
)

type ProblemReportSwitch interface {
	Enabled(ctx context.Context) (bool, error)
}

type ApplicationHandler struct {
	appConfig      *config.AppConfig
	experimental   *experimental.Features
	problemReports ProblemReportSwitch
	startedAt      time.Time
}

type ApplicationDatabaseInfo struct {
	Engine string `json:"engine"`
	Target string `json:"target"`
}

type ApplicationInfoResponse struct {
	Version              string                  `json:"version"`
	Commit               string                  `json:"commit,omitempty"`
	CommitShort          string                  `json:"commitShort,omitempty"`
	BuildDate            string                  `json:"buildDate,omitempty"`
	StartedAt            string                  `json:"startedAt"`
	UptimeSeconds        int64                   `json:"uptimeSeconds"`
	GoVersion            string                  `json:"goVersion"`
	GoOS                 string                  `json:"goOS"`
	GoArch               string                  `json:"goArch"`
	BaseURL              string                  `json:"baseUrl"`
	Host                 string                  `json:"host"`
	Port                 int                     `json:"port"`
	ConfigDir            string                  `json:"configDir"`
	DataDir              string                  `json:"dataDir"`
	AuthMode             string                  `json:"authMode"`
	OIDCEnabled          bool                    `json:"oidcEnabled"`
	BuiltInLogin         bool                    `json:"builtInLoginEnabled"`
	OIDCIssuerHost       string                  `json:"oidcIssuerHost,omitempty"`
	CheckForUpdates      bool                    `json:"checkForUpdates"`
	Database             ApplicationDatabaseInfo `json:"database"`
	ExperimentalFeatures []string                `json:"experimentalFeatures"`
	ProblemReports       bool                    `json:"problemReports"`
}

func NewApplicationHandler(appConfig *config.AppConfig, experimentalFeatures *experimental.Features, problemReports ProblemReportSwitch, startedAt time.Time) *ApplicationHandler {
	return &ApplicationHandler{
		appConfig:      appConfig,
		experimental:   experimentalFeatures,
		problemReports: problemReports,
		startedAt:      startedAt,
	}
}

func (h *ApplicationHandler) GetInfo(w http.ResponseWriter, r *http.Request) {
	if h.appConfig == nil || h.appConfig.Config == nil {
		RespondError(w, http.StatusInternalServerError, "Application configuration is unavailable")
		return
	}

	problemReports, err := h.problemReports.Enabled(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("Failed to read the Problem reports switch")
		RespondError(w, http.StatusInternalServerError, "read the Problem reports switch: "+err.Error())
		return
	}

	cfg := h.appConfig.Config.Live()
	commit := strings.TrimSpace(buildinfo.Commit)

	response := ApplicationInfoResponse{
		Version:              strings.TrimSpace(buildinfo.Version),
		Commit:               commit,
		CommitShort:          shortCommit(commit),
		BuildDate:            strings.TrimSpace(buildinfo.Date),
		StartedAt:            h.startedAt.UTC().Format(time.RFC3339),
		UptimeSeconds:        uptimeSeconds(h.startedAt),
		GoVersion:            runtime.Version(),
		GoOS:                 runtime.GOOS,
		GoArch:               runtime.GOARCH,
		BaseURL:              cfg.BaseURL,
		Host:                 cfg.Host,
		Port:                 cfg.Port,
		ConfigDir:            h.appConfig.GetConfigDir(),
		DataDir:              h.appConfig.GetDataDir(),
		AuthMode:             authMode(cfg),
		OIDCEnabled:          cfg.OIDCEnabled,
		BuiltInLogin:         !cfg.OIDCDisableBuiltInLogin,
		OIDCIssuerHost:       oidcIssuerHost(cfg.OIDCIssuer),
		CheckForUpdates:      cfg.CheckForUpdates,
		Database:             databaseInfo(cfg, h.appConfig),
		ExperimentalFeatures: h.experimental.Names(),
		ProblemReports:       problemReports,
	}

	RespondJSON(w, r, http.StatusOK, response)
}

func shortCommit(commit string) string {
	const shortLen = 8

	trimmed := strings.TrimSpace(commit)
	if trimmed == "" {
		return ""
	}
	if len(trimmed) > shortLen {
		return trimmed[:shortLen]
	}

	return trimmed
}

func uptimeSeconds(startedAt time.Time) int64 {
	if startedAt.IsZero() {
		return 0
	}

	uptime := time.Since(startedAt)
	if uptime < 0 {
		return 0
	}

	return int64(uptime.Seconds())
}

func authMode(cfg *domain.Config) string {
	switch {
	case cfg == nil:
		return "builtin"
	case cfg.IsAuthDisabled():
		return "disabled"
	case cfg.OIDCEnabled:
		return "oidc"
	default:
		return "builtin"
	}
}

func databaseInfo(cfg *domain.Config, appCfg *config.AppConfig) ApplicationDatabaseInfo {
	engine := normalizeDatabaseEngine(cfg.DatabaseEngine)

	info := ApplicationDatabaseInfo{
		Engine: engine,
	}

	switch engine {
	case "sqlite":
		if appCfg != nil {
			info.Target = appCfg.GetDatabasePath()
		}
	case "postgres":
		info.Target = postgresTarget(cfg)
	default:
		info.Target = "configured"
	}

	return info
}

func normalizeDatabaseEngine(raw string) string {
	engine := strings.ToLower(strings.TrimSpace(raw))
	switch engine {
	case "":
		return "sqlite"
	case "postgresql":
		return "postgres"
	default:
		return engine
	}
}

func postgresTarget(cfg *domain.Config) string {
	host := strings.TrimSpace(cfg.DatabaseHost)
	port := cfg.DatabasePort
	name := strings.TrimSpace(cfg.DatabaseName)

	if dsn := strings.TrimSpace(cfg.DatabaseDSN); dsn != "" {
		parsed, err := pgconn.ParseConfig(dsn)
		if err != nil {
			return "dsn-configured"
		}
		host, port, name = parsed.Host, int(parsed.Port), parsed.Database
	}

	address := net.JoinHostPort(host, strconv.Itoa(port))
	switch {
	case host != "" && name != "":
		return address + "/" + name
	case host != "":
		return address
	case name != "":
		return name
	default:
		return "configured"
	}
}

func oidcIssuerHost(rawIssuer string) string {
	issuer := strings.TrimSpace(rawIssuer)
	if issuer == "" {
		return ""
	}

	parsed, err := url.Parse(issuer)
	if err != nil {
		return ""
	}

	return strings.TrimSpace(parsed.Host)
}
