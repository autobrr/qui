// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/fakebrrbin"
	"github.com/autobrr/qui/internal/testutil/sshtest"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

var markerKey = []byte("01234567890123456789012345678901")

var markerTime = time.Date(2026, 11, 20, 8, 0, 0, 0, time.UTC)

type markerRig struct {
	t       *testing.T
	db      *database.DB
	store   *models.ProblemReportStore
	cfg     *domain.Config
	markers []string
	fake    *fakebrrbin.Fake
	service *Service
}

func TestNoStoredSecretReachesBrrbinSQLite(t *testing.T) {
	checkNoStoredSecretReachesBrrbin(t, testdb.NewMigratedSQLite(t, "report-markers"))
}

func TestNoStoredSecretReachesBrrbinPostgresIntegration(t *testing.T) {
	checkNoStoredSecretReachesBrrbin(t, testdb.NewMigratedPostgres(t, "report-markers"))
}

func checkNoStoredSecretReachesBrrbin(t *testing.T, db *database.DB) {
	rig := newMarkerRig(t, db)
	rig.plantRows()
	rig.plantColumns()
	rig.plantConfig()

	all := strings.Join(rig.markers, " ")
	report := Report{
		SubmissionID:   "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:           "Torrents stall. " + all,
		StartedFrom:    StartedFromSearch,
		Qui:            map[string]any{"version": all},
		Instances:      []any{map[string]any{"state": all}},
		Notices:        []any{map[string]any{"cause": all}},
		Browser:        map[string]any{"route": all, all: "key"},
		FailedRequests: []any{map[string]any{"path": "/api/" + all, "error": all}},
		Logs:           ReportLogs{Scope: LogScopeAll, Lines: rig.markers},
		Search: map[string]any{
			"trace":          map[string]any{"rejectedCandidates": []any{map[string]any{"title": all}}},
			"torrentName":    all,
			"indexerNames":   []any{all},
			"gazelleLookups": []any{map[string]any{"detail": all}},
		},
		MatchPolicy: map[string]any{"rules": []any{all}},
		SearchScope: map[string]any{"torznabIndexers": []any{map[string]any{"name": all}}},
	}
	sent, err := rig.service.Send(t.Context(), report, nil, Sender{Anonymous: true})
	require.NoError(t, err)

	requests := rig.fake.Requests()
	require.Len(t, requests, 1)
	body := string(requests[0].Report)
	require.Contains(t, body, "REDACTED")
	for _, marker := range rig.markers {
		encoded, err := json.Marshal(marker)
		require.NoError(t, err)
		assert.NotContains(t, body, marker)
		assert.NotContains(t, body, string(encoded[1:len(encoded)-1]))
		assert.NotContains(t, sent.Text, marker)
	}
}

func newMarkerRig(t *testing.T, db *database.DB) *markerRig {
	t.Helper()
	store, err := models.NewProblemReportStore(db, markerKey)
	require.NoError(t, err)
	reader, err := models.NewStoredSecretReader(db, markerKey)
	require.NoError(t, err)
	rig := &markerRig{t: t, db: db, store: store, cfg: &domain.Config{}, fake: fakebrrbin.New()}
	brrbin := httptest.NewServer(rig.fake)
	t.Cleanup(brrbin.Close)
	rig.service = NewService(brrbin.URL, brrbin.Client(), store, Sources{
		Secrets: StoreSecrets{Stored: reader, Config: func() *domain.Config { return rig.cfg }},
	})
	return rig
}

func (rig *markerRig) plantRows() {
	t, ctx := rig.t, rig.t.Context()
	instances, err := models.NewInstanceStore(rig.db, markerKey)
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "seedbox", "http://seedbox.example.invalid:8080", "user", "password", new("basic"), new("basic"), false, new(true), "key")
	require.NoError(t, err)
	sshKey := sshtest.PrivateKey("")
	require.NoError(t, instances.SetSSHCredentials(ctx, instance.ID, "ssh.example.invalid", 22, "user", sshKey))
	rig.markers = append(rig.markers, strings.TrimSpace(sshKey))

	arr, err := models.NewArrInstanceStore(rig.db, markerKey)
	require.NoError(t, err)
	_, err = arr.Create(ctx, models.ArrInstanceTypeSonarr, "sonarr", "http://sonarr:8989", "key", new("basic"), new("basic"), true, 1, 5)
	require.NoError(t, err)
	indexers, err := models.NewTorznabIndexerStore(rig.db, markerKey)
	require.NoError(t, err)
	_, err = indexers.Create(ctx, "indexer", "http://prowlarr:9696/1/", "key", new("basic"), new("basic"), true, 1, 5)
	require.NoError(t, err)
	crossSeed, err := models.NewCrossSeedStore(rig.db, markerKey)
	require.NoError(t, err)
	_, err = crossSeed.UpsertSettings(ctx, &models.CrossSeedAutomationSettings{RedactedAPIKey: "key", OrpheusAPIKey: "key", SeasonPackTVDBAPIKey: "key", SeasonPackTVDBPIN: "pin"})
	require.NoError(t, err)
	_, err = models.NewNotificationTargetStore(rig.db).Create(ctx, &models.NotificationTargetCreate{Name: "ntfy", URL: "ntfy://ntfy.example.invalid/topic", Enabled: true})
	require.NoError(t, err)
	require.NoError(t, database.NewLicenseRepo(rig.db).StoreLicense(ctx, &models.ProductLicense{
		LicenseKey: "key", ProductName: "premium", Status: "active", ActivatedAt: markerTime, LastValidated: markerTime, CreatedAt: markerTime, UpdatedAt: markerTime,
	}))
	_, _, err = models.NewAPIKeyStore(rig.db).Create(ctx, "script", models.AllPermissions(), nil)
	require.NoError(t, err)
	_, _, err = models.NewClientAPIKeyStore(rig.db).Create(ctx, "sonarr", instance.ID)
	require.NoError(t, err)
	_, err = models.NewUserStore(rig.db).Create(ctx, "admin", "hash")
	require.NoError(t, err)
	_, err = rig.store.InstallKey(ctx)
	require.NoError(t, err)
	require.NoError(t, rig.store.SaveSignIn(ctx, models.ProblemReportSignIn{Token: "token", Provider: "github", Name: "someone"}))

	for _, insert := range []struct {
		query string
		args  []any
	}{
		{`INSERT INTO sessions (token, data, expiry) VALUES (?, ?, ?)`, []any{"token", []byte("data"), 2461410.5}},
		{`INSERT INTO share_tracker_settings (id, port, public_address, trusted_proxies) VALUES (1, 7000, ?, '[]')`, []any{"http://share.example.invalid"}},
		{`INSERT INTO share_settings (id, max_active, peers_per_share, tracker_url, default_days, default_end_at_first_download, default_first_downloader_only)
			VALUES (1, 5, 5, ?, 7, ?, ?)`, []any{"udp://tracker.example.invalid:6969/announce", false, false}},
		{`INSERT INTO shares (instance_id, hash, name, save_path, files_json, size, helper_hash, tracker, owner_secret, recipient_secret, torrent_file,
			end_at_first_download, first_downloader_only, holder, expires_at, state, created_at)
			VALUES (?, ?, 'Show', '/data', '[]', 1, ?, 'own', 'owner', 'recipient', ?, ?, ?, '', ?, 'active', ?)`,
			[]any{instance.ID, strings.Repeat("a", 40), strings.Repeat("b", 40), []byte("d4:infoe"), false, false, markerTime, markerTime}},
	} {
		_, err := rig.db.ExecContext(ctx, insert.query, insert.args...)
		require.NoError(t, err, insert.query)
	}
}

func (rig *markerRig) plantColumns() {
	t, ctx := rig.t, rig.t.Context()
	cipher, err := models.NewCredentialCipher(markerKey)
	require.NoError(t, err)
	for i, column := range models.SecretColumns {
		if column.Storage == models.StoredAsSSHKey {
			continue
		}
		marker := fmt.Sprintf("qui-marker-%02d-%s", i, strings.ReplaceAll(column.Column, "_", "-"))
		stored := marker
		switch column.Meaning {
		case models.SecretValue, models.SecretUserName:
			rig.markers = append(rig.markers, marker)
		case models.SecretAddress:
			stored = "https://" + marker + ".example.invalid:9443/path"
			rig.markers = append(rig.markers, stored, marker+".example.invalid:9443", marker+".example.invalid")
		case models.SecretNotificationURL:
			stored = "ntfy://ntfy.example.invalid/" + marker
			rig.markers = append(rig.markers, stored, marker)
		case models.SecretKeyHash:
			sum := sha256.Sum256([]byte(marker))
			key := hex.EncodeToString(sum[:])
			sum = sha256.Sum256([]byte(key))
			stored = hex.EncodeToString(sum[:])
			rig.markers = append(rig.markers, key)
		}

		var value any = stored
		switch column.Storage {
		case models.StoredAsText, models.StoredAsSSHKey:
		case models.StoredEncrypted:
			value, err = cipher.Encrypt(stored, nil)
			require.NoError(t, err)
		case models.StoredInStringPool:
			ids, err := dbinterface.InternStrings(ctx, rig.db, stored)
			require.NoError(t, err)
			value = ids[0]
		}
		result, err := rig.db.ExecContext(ctx, fmt.Sprintf(`UPDATE %q SET %s = ?`, column.Table, column.Column), value)
		require.NoError(t, err)
		planted, err := result.RowsAffected()
		require.NoError(t, err)
		require.Positive(t, planted, "table %s has no row, so %s holds no marker: add a row in plantRows", column.Table, column.Column)
	}
}

func (rig *markerRig) plantConfig() {
	value := reflect.ValueOf(rig.cfg).Elem()
	for i := range value.NumField() {
		key := configKey(value.Type().Field(i))
		mark, secret := secretConfigKeys[key]
		if !secret {
			continue
		}
		marker := "qui-config-marker-" + strings.ToLower(key)
		stored := marker
		switch mark {
		case configValue:
		case configAddress:
			stored = "https://" + marker + ".example.invalid"
			rig.markers = append(rig.markers, marker+".example.invalid")
		case configDSN:
			stored = "postgres://qui:" + marker + "-password@" + marker + "-host.example.invalid:5432/qui"
			rig.markers = append(rig.markers, marker+"-password", marker+"-host.example.invalid")
		case configUserList:
			stored = marker + "-user:" + marker + "-hash"
			rig.markers = append(rig.markers, marker+"-user", marker+"-hash")
		}
		rig.markers = append(rig.markers, stored)
		switch field := value.Field(i); field.Kind() {
		case reflect.String:
			field.SetString(stored)
		case reflect.Slice:
			field.Set(reflect.ValueOf([]string{stored}))
		default:
			require.FailNow(rig.t, "config key "+key+" is marked as a secret but holds no text")
		}
	}
}

func TestSendRefusesABodyThatStillHoldsASecret(t *testing.T) {
	rig := newMarkerRig(t, testdb.NewMigratedSQLite(t, "report-leak"))
	rig.cfg.SessionSecret = "first-secret-value"
	rig.cfg.DatabasePassword = "TEDxyz123"
	var logged bytes.Buffer
	previous := log.Logger
	log.Logger = zerolog.New(&logged)
	t.Cleanup(func() { log.Logger = previous })

	sent, err := rig.service.Send(t.Context(), Report{
		SubmissionID: "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:         "My key is first-secret-valuexyz123",
		StartedFrom:  StartedFromMenu,
		Logs:         ReportLogs{Scope: LogScopeNone},
	}, nil, Sender{Anonymous: true})

	assert.Nil(t, sent)
	assert.Equal(t, &RefusalError{Status: http.StatusInternalServerError, Reason: ReasonSecretFound}, err)
	assert.Empty(t, rig.fake.Requests())
	rows, err := rig.store.SentReports(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows)
	assert.Contains(t, logged.String(), `"part":"text"`)
	assert.NotContains(t, logged.String(), "TEDxyz123")
	assert.NotContains(t, logged.String(), "first-secret-value")
}

func TestSendKeepsTheEnvelopeWhenASecretMatchesIt(t *testing.T) {
	rig := newMarkerRig(t, testdb.NewMigratedSQLite(t, "report-envelope"))
	rig.cfg.SessionSecret = "search"
	rig.cfg.DatabasePassword = "2f8a1d3b4c5e"
	rig.cfg.OIDCClientSecret = "warnings"

	sent, err := rig.service.Send(t.Context(), Report{
		SubmissionID: "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:         "The search finds nothing",
		StartedFrom:  StartedFromSearch,
		Logs:         ReportLogs{Scope: LogScopeWarnings, Lines: []string{}},
		Search:       map[string]any{"torrentName": "Some.Show.S01.1080p.WEB-DL-GRP"},
	}, nil, Sender{Anonymous: true})
	require.NoError(t, err)

	requests := rig.fake.Requests()
	require.Len(t, requests, 1)
	var body Report
	require.NoError(t, json.Unmarshal(requests[0].Report, &body))
	assert.Equal(t, "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e", body.SubmissionID)
	assert.Equal(t, StartedFromSearch, body.StartedFrom)
	assert.Equal(t, LogScopeWarnings, body.Logs.Scope)
	assert.Equal(t, "The REDACTED finds nothing", body.Text)
	assert.Equal(t, map[string]any{"torrentName": "Some.Show.S01.1080p.WEB-DL-GRP"}, body.Search)
	assert.Equal(t, "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e", sent.SubmissionID)
}

func TestSendRemovesAShortSecretOnlyAsAWholeWord(t *testing.T) {
	rig := newMarkerRig(t, testdb.NewMigratedSQLite(t, "report-short"))
	rig.cfg.DatabasePassword = "p4ss!"
	rig.cfg.OIDCAllowedSubject = "admin"
	rig.cfg.MetricsBasicAuthUsers = "media:$2y$10$abcdefghijklmnopqrstuv"

	_, err := rig.service.Send(t.Context(), Report{
		SubmissionID: "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:         "The failing value was [p4ss!] for admin, see the administrator notes in /mnt/media",
		StartedFrom:  StartedFromMenu,
		Logs:         ReportLogs{Scope: LogScopeAll, Lines: []string{`{"message":"login failed for admin with p4ss!"}`}},
	}, nil, Sender{Anonymous: true})
	require.NoError(t, err)

	requests := rig.fake.Requests()
	require.Len(t, requests, 1)
	var body Report
	require.NoError(t, json.Unmarshal(requests[0].Report, &body))
	assert.Equal(t, "The failing value was [REDACTED] for REDACTED, see the administrator notes in /mnt/media", body.Text)
	assert.Equal(t, []string{`{"message":"login failed for REDACTED with REDACTED"}`}, body.Logs.Lines)
}

func TestSendRemovesASecretThatIsANumber(t *testing.T) {
	rig := newMarkerRig(t, testdb.NewMigratedSQLite(t, "report-number"))
	rig.cfg.DatabasePassword = "987654321"

	_, err := rig.service.Send(t.Context(), Report{
		SubmissionID: "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:         "Torrents stall",
		StartedFrom:  StartedFromMenu,
		Browser:      map[string]any{"value": 987654321, "width": 1280},
		Logs:         ReportLogs{Scope: LogScopeNone},
	}, nil, Sender{Anonymous: true})
	require.NoError(t, err)

	requests := rig.fake.Requests()
	require.Len(t, requests, 1)
	var body Report
	require.NoError(t, json.Unmarshal(requests[0].Report, &body))
	assert.Equal(t, map[string]any{"value": "REDACTED", "width": float64(1280)}, body.Browser)
}

func TestSecretCheckFindsASecretThatIsANumber(t *testing.T) {
	c := newCleaner(Secrets{Credentials: []string{"987654321"}})

	part, err := c.partWithSecret([]byte(`{"browser":{"value":987654321,"width":1280},"logs":{"scope":"none","lines":[]}}`))
	require.NoError(t, err)
	assert.Equal(t, "browser", part)
}

func TestSendKeepsTheLogFieldNamesWhenASecretMatchesThem(t *testing.T) {
	rig := newMarkerRig(t, testdb.NewMigratedSQLite(t, "report-log-names"))
	rig.cfg.DatabasePassword = "scope"
	rig.cfg.OIDCClientSecret = "lines"

	_, err := rig.service.Send(t.Context(), Report{
		SubmissionID: "0b7c1a52-6f43-4d6e-9c7e-2f8a1d3b4c5e",
		Text:         "Torrents stall",
		StartedFrom:  StartedFromMenu,
		Logs:         ReportLogs{Scope: LogScopeAll, Lines: []string{"sync finished"}},
	}, nil, Sender{Anonymous: true})
	require.NoError(t, err)

	requests := rig.fake.Requests()
	require.Len(t, requests, 1)
	var body Report
	require.NoError(t, json.Unmarshal(requests[0].Report, &body))
	assert.Equal(t, ReportLogs{Scope: LogScopeAll, Lines: []string{"sync finished"}}, body.Logs)
}

func TestSecretCheckNamesTheLogsWhenALogLineHoldsASecret(t *testing.T) {
	c := newCleaner(Secrets{Credentials: []string{"TEDxyz123"}})

	part, err := c.partWithSecret([]byte(`{"text":"ok","logs":{"scope":"all","lines":["sync finished","REDACTEDxyz123"]}}`))
	require.NoError(t, err)
	assert.Equal(t, "logs", part)
}
