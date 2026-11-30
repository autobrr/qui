// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/arr"
)

func TestCheckWebhookReportedSizeFallback(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{ID: 11, Name: "primary", IsActive: true}
	tests := []struct {
		name          string
		request       *WebhookCheckRequest
		source        qbt.Torrent
		wantMatch     bool
		wantMatchType string
	}{
		{
			name: "strict metadata within tolerance reports size",
			request: &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID},
				TorrentName: "Starbound.Route.2025.1080p.WEB-DL.H.264-LUMA",
				Size:        1_000_500,
			},
			source: qbt.Torrent{
				Hash: fakeHash("strict-tolerance"), Name: "Starbound.Route.2025.1080p.WEB-DL.H.264-LUMA",
				Size: 1_000_000, TotalSize: 1_000_000, Progress: 1,
			},
			wantMatch: true, wantMatchType: "size",
		},
		{
			name: "equal positive bytes permit codec difference as exact",
			request: &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID},
				TorrentName: "Starbound.Route.2025.1080p.WEB-DL.H.265-LUMA",
				Size:        2_000_000,
			},
			source: qbt.Torrent{
				Hash: fakeHash("codec-exact"), Name: "Starbound.Route.2025.1080p.WEB-DL.H.264-LUMA",
				Size: 1_000_000, TotalSize: 2_000_000, Progress: 1,
			},
			wantMatch: true, wantMatchType: "exact",
		},
		{
			name: "nonexact positive bytes reject codec difference",
			request: &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID},
				TorrentName: "Starbound.Route.2025.1080p.WEB-DL.H.265-LUMA",
				Size:        2_000_500,
			},
			source: qbt.Torrent{
				Hash: fakeHash("codec-nonexact"), Name: "Starbound.Route.2025.1080p.WEB-DL.H.264-LUMA",
				Size: 1_000_000, TotalSize: 2_000_000, Progress: 1,
			},
			wantMatch: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			service := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
				Sync:      newFakeSyncManager(instance, []qbt.Torrent{tt.source}, nil),
			})
			service.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{}}

			response, err := checkOnHeld(t, service, tt.request)
			require.NoError(t, err)
			require.Equal(t, tt.wantMatch, response.CanCrossSeed)
			if !tt.wantMatch {
				require.Empty(t, response.Matches)
				return
			}
			require.Len(t, response.Matches, 1)
			require.Equal(t, tt.wantMatchType, response.Matches[0].MatchType)
		})
	}
}

func TestCheckWebhookUnknownSizePreflight(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{ID: 12, Name: "primary", IsActive: true}
	tests := []struct {
		name         string
		announcement string
		sourceName   string
		skipRecheck  bool
		wantMatch    bool
	}{
		{
			name: "strict metadata", announcement: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: true,
		},
		{
			name: "codec difference", announcement: "Silver.Harbor.S01E05.1080p.WEB-DL.H.265-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: true,
		},
		{
			name: "source difference", announcement: "Silver.Harbor.S01E05.1080p.BluRay.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: true,
		},
		{
			name: "title difference", announcement: "Northern.Orbit.S01E05.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: false,
		},
		{
			name: "season difference", announcement: "Silver.Harbor.S02E05.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: false,
		},
		{
			name: "episode difference", announcement: "Silver.Harbor.S01E06.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: false,
		},
		{
			name: "explicit group conflict", announcement: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-NOVA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantMatch: false,
		},
		{
			name: "video audio difference", announcement: "Silver.Harbor.S01E05.1080p.BluRay.FLAC.2.0.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.BluRay.AAC.2.0.H.264-LUMA", wantMatch: true,
		},
		{
			name: "music same format", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB FLAC]", wantMatch: true,
		},
		{
			name: "music mp3 against flac", announcement: "Lumen Fields - Quiet Rivers [2025] (CD MP3 320)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [CD FLAC]", wantMatch: false,
		},
		{
			name: "music v0 against 320", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB MP3 V0 (VBR))",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 320]", wantMatch: false,
		},
		{
			name: "music bitrate after an mp3 tag", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB MP3 V0 (VBR))",
			sourceName: "Lumen Fields - Quiet Rivers (2025) WEB MP3-320", wantMatch: false,
		},
		{
			name: "music same bitrate", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB MP3 320)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 320]", wantMatch: true,
		},
		{
			name: "music 24-bit against flac with no bit depth", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24BIT Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB FLAC]", wantMatch: true,
		},
		{
			name: "music flac with no bit depth against 16-bit", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC Lossless)",
			sourceName: "Lumen_Fields-Quiet_Rivers-16BIT-WEB-FLAC-2025-LUMA", wantMatch: true,
		},
		{
			name: "music 24-bit against 16-bit", announcement: "Lumen_Fields-Quiet_Rivers-24BIT-WEB-FLAC-2025-LUMA",
			sourceName: "Lumen_Fields-Quiet_Rivers-16BIT-WEB-FLAC-2025-LUMA", wantMatch: false,
		},
		{
			name: "music plain flac against 24-bit", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers - FLAC (24bit-48kHz)", wantMatch: false,
		},
		{
			name: "music 24-bit on both", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24BIT Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 24bit FLAC]", wantMatch: true,
		},
		{
			name: "music format missing locally", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB MP3 320)",
			sourceName: "Lumen Fields - Quiet Rivers (2025)", wantMatch: true,
		},
		{
			name: "music artist and format missing locally", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC Lossless)",
			sourceName: "Quiet Rivers", wantMatch: false,
		},
		{
			name: "music artist missing on both names", announcement: "Quiet Rivers [2025] (WEB FLAC Lossless)",
			sourceName: "Quiet Rivers", wantMatch: false,
		},
		{
			name: "music album title that reads as a bitrate", announcement: "Northwind - Highway 192 [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Highway 192 (2025)", wantMatch: true,
		},
		{
			name: "music artist missing locally with a format", announcement: "Various Composers performed by Lumen Fields - Lumen Fields Recital [2025] (CD FLAC Lossless)",
			sourceName: "Lumen Fields Recital (2025) [Flac]", wantMatch: true,
		},
		{
			name: "music 24-bit written as a sample rate", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24-96 Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 24bit FLAC]", wantMatch: true,
		},
		{
			name: "music 16-bit written as a sample rate against 24-bit", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24BIT Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) - WEB FLAC 16-44", wantMatch: false,
		},
		{
			name: "music album title with a codec word", announcement: "Northwind - Magnum Opus [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Magnum Opus (2025)", wantMatch: true,
		},
		{
			name: "music album title that starts with a codec word", announcement: "Northwind - Opus No. 5 [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Opus No. 5 (2025)", wantMatch: true,
		},
		{
			name: "music format after the year", announcement: "Lumen Fields - Quiet Rivers [2025] (CD MP3 320)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) - FLAC", wantMatch: false,
		},
		{
			name: "music scene name with a source", announcement: "Lumen Fields - Quiet Rivers [2025] (CD MP3 320)",
			sourceName: "Lumen_Fields-Quiet_Rivers-CD-FLAC-2025-LUMA", wantMatch: false,
		},
		{
			name: "music work number in brackets", announcement: "Northwind - Symphony (Opus 5) [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Symphony (Opus 5) (2025)", wantMatch: true,
		},
		{
			name: "music work number with a word in brackets", announcement: "Northwind - Symphony (Opus No. 5) [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Symphony (Opus No. 5) (2025)", wantMatch: true,
		},
		{
			name: "music remix tag with a codec word", announcement: "Northwind - Quiet Rivers (MP3 Remix) [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Quiet Rivers (MP3 Remix) (2025)", wantMatch: true,
		},
		{
			name: "music edition tag with a codec word", announcement: "Northwind - Quiet Rivers (AAC Edition) [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Quiet Rivers (AAC Edition) (2025)", wantMatch: true,
		},
		{
			name: "music work number after a bracketed tag", announcement: "Northwind - Symphony (Live) Opus 5 [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Symphony (Live) Opus 5 (2025)", wantMatch: true,
		},
		{
			name: "music codec word after a bracketed tag", announcement: "Northwind - Symphony (Live) Opus [2025] (WEB FLAC Lossless)",
			sourceName: "Northwind - Symphony (Live) Opus (2025)", wantMatch: true,
		},
		{
			name: "music 24-bit with a decimal sample rate", announcement: "Lumen Fields - Quiet Rivers [2025] WEB FLAC (24/44.1)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 24bit FLAC]", wantMatch: true,
		},
		{
			name: "music mp3 against flac with a decimal sample rate", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB MP3 320)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB FLAC 24/44.1]", wantMatch: false,
		},
		{
			name: "music sample rate that reads as a bitrate", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24BIT Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [24/192]", wantMatch: true,
		},
		{
			name: "music 24-bit written as a sample rate in kHz", announcement: "Lumen Fields - Quiet Rivers [2025] (WEB FLAC 24-96kHz Lossless)",
			sourceName: "Lumen Fields - Quiet Rivers (2025) [WEB 24bit FLAC]", wantMatch: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			service := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
				Sync: newFakeSyncManager(instance, []qbt.Torrent{{
					Hash: fakeHash("unknown-" + tt.name), Name: tt.sourceName, Size: 2_000_000, TotalSize: 2_000_000, Progress: 1,
				}}, nil),
			})
			service.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{SkipRecheck: tt.skipRecheck}}
			service.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
				t.Fatal("webhook check must not invoke CrossSeed")
				return nil, nil
			})

			response, err := checkOnHeld(t, service, &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID}, TorrentName: tt.announcement,
			})
			require.NoError(t, err)
			require.Equal(t, tt.wantMatch, response.CanCrossSeed)
			if tt.wantMatch {
				require.Len(t, response.Matches, 1)
				require.Equal(t, "metadata", response.Matches[0].MatchType)
			} else {
				require.Empty(t, response.Matches)
			}
		})
	}
}

func TestCheckWebhookNearMissLog(t *testing.T) {
	previousLogger := log.Logger
	previousLevel := zerolog.GlobalLevel()
	t.Cleanup(func() {
		log.Logger = previousLogger
		zerolog.SetGlobalLevel(previousLevel)
	})
	zerolog.SetGlobalLevel(zerolog.DebugLevel)

	instance := &models.Instance{ID: 12, Name: "primary", IsActive: true}
	tests := []struct {
		name         string
		announcement string
		sourceName   string
		skipRecheck  bool
		wantLog      bool
	}{
		{
			name: "same group", announcement: "Silver.Harbor.S01E06.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-LUMA", wantLog: true,
		},
		{
			name: "same fansub tag", announcement: "[SubsPlease] Kingdom - 12 (1080p) [ABCD1234].mkv",
			sourceName: "[SubsPlease] Kingdom - 11 (1080p) [EF012345].mkv", wantLog: true,
		},
		{
			name: "other group", announcement: "Silver.Harbor.S01E06.1080p.WEB-DL.H.264-LUMA",
			sourceName: "Silver.Harbor.S01E05.1080p.WEB-DL.H.264-NOVA", wantLog: false,
		},
		{
			name: "fansub tag split across group and site", announcement: fansubTaggedPack,
			sourceName: fansubBracketPack, skipRecheck: true, wantLog: true,
		},
		{
			name: "split bracket pack of another fansub", announcement: otherFansubTagged,
			sourceName: fansubBracketPack, skipRecheck: true, wantLog: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var logs bytes.Buffer
			log.Logger = zerolog.New(&logs).Level(zerolog.DebugLevel)
			service := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
				Sync: newFakeSyncManager(instance, []qbt.Torrent{{
					Hash: fakeHash("near-miss"), Name: tt.sourceName, Size: 2_000_000, TotalSize: 2_000_000, Progress: 1,
				}}, nil),
			})
			service.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{SkipRecheck: tt.skipRecheck}}

			response, err := checkOnHeld(t, service, &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID}, TorrentName: tt.announcement,
			})
			require.NoError(t, err)
			require.False(t, response.CanCrossSeed)
			require.Equal(t, tt.wantLog, bytes.Contains(logs.Bytes(), []byte("Webhook check: rejected near miss")))
		})
	}
}

func TestCheckWebhookMatchesAlternateTitlesWithoutAnArrCall(t *testing.T) {
	t.Parallel()

	const (
		sourceName   = "[KiraSubs] Frieren S2 - 10 (1080p) [ABCD1234].mkv"
		announceName = "Sousou no Frieren S02E10 1080p WEB-DL AAC2.0 H.264-KiraSubs"
		size         = int64(1_500_000_000)
	)
	instance := &models.Instance{ID: 14, Name: "primary", IsActive: true}

	tests := []struct {
		name      string
		sources   []AlternateTitleSource
		wantMatch bool
	}{
		{name: "alternate titles of the held release recover the match", sources: []AlternateTitleSource{corpusAlternateTitles{"Frieren: Beyond Journey's End", "Sousou no Frieren"}}, wantMatch: true},
		{name: "no source keeps rejecting"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source := qbt.Torrent{Hash: fakeHash("frieren-source"), Name: sourceName, Size: size, TotalSize: size, Progress: 1}
			unrelated := qbt.Torrent{Hash: fakeHash("unrelated-source"), Name: "Quiet.Signal.2025.1080p.WEB-DL.H.264-LUMA", Size: size, TotalSize: size, Progress: 1}
			spy := &spyARRLookupService{result: &arr.ExternalIDsResult{Titles: []string{"Sousou no Frieren"}, TitlesKnown: true}}
			service := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
				Sync: newFakeSyncManager(instance, []qbt.Torrent{source, unrelated}, map[string]qbt.TorrentFiles{
					source.Hash:    {{Name: source.Name, Size: size}},
					unrelated.Hash: {{Name: unrelated.Name + ".mkv", Size: size}},
				}),
				Arr: spy,
			})
			service.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{}}
			startHeldTitlesOnFake(t, service, tt.sources...)
			requireCaughtUpOn(t, service, "tv")

			response, err := service.CheckWebhook(t.Context(), &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID},
				TorrentName: announceName,
				Size:        uint64(size),
			})
			require.NoError(t, err)
			require.Equal(t, tt.wantMatch, response.CanCrossSeed)
			require.Zero(t, spy.calls, "the check asks Sonarr nothing about the announce")
			if tt.wantMatch {
				require.Len(t, response.Matches, 1)
				require.Equal(t, "exact", response.Matches[0].MatchType)
			} else {
				require.Empty(t, response.Matches)
			}
		})
	}
}

func TestCheckWebhookAnnouncementCheapGate(t *testing.T) {
	t.Parallel()

	const sourceSize = int64(2_000_000)
	instance := &models.Instance{ID: 13, Name: "primary", IsActive: true}
	tests := []struct {
		name          string
		announcement  string
		size          uint64
		wantMatch     bool
		wantMatchType string
		wantLookups   int
	}{
		{
			name:         "unknown strict avoids file lookup",
			announcement: "Quiet.Signal.2025.1080p.WEB-DL.H.264-LUMA",
			wantMatch:    true, wantMatchType: "metadata", wantLookups: 0,
		},
		{
			name:         "nonexact codec avoids file lookup",
			announcement: "Quiet.Signal.2025.1080p.WEB-DL.H.265-LUMA",
			size:         uint64(sourceSize + 500),
			wantLookups:  0,
		},
		{
			name:         "nonexact strict tolerance avoids file lookup",
			announcement: "Quiet.Signal.2025.1080p.WEB-DL.H.264-LUMA",
			size:         uint64(sourceSize + 500),
			wantMatch:    true, wantMatchType: "size", wantLookups: 0,
		},
		{
			name:         "exact codec uses file lookup",
			announcement: "Quiet.Signal.2025.1080p.WEB-DL.H.265-LUMA",
			size:         uint64(sourceSize),
			wantMatch:    true, wantMatchType: "exact", wantLookups: 1,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source := qbt.Torrent{
				Hash: fakeHash("cheap-gate"), Name: "Quiet.Signal.2025.1080p.WEB-DL.H.264-LUMA",
				Size: sourceSize - 10_000, TotalSize: sourceSize, Progress: 1,
			}
			sync := &announcementLookupCountingSyncManager{fakeSyncManager: newFakeSyncManager(instance, []qbt.Torrent{source}, map[string]qbt.TorrentFiles{
				source.Hash: {{Name: source.Name + ".mkv", Size: sourceSize}},
			})}
			service := testService(t, Parts{
				Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
				Sync:      sync,
			})
			service.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{}}

			response, err := checkOnHeld(t, service, &WebhookCheckRequest{
				InstanceIDs: []int{instance.ID}, TorrentName: tt.announcement, Size: tt.size,
			})
			require.NoError(t, err)
			require.Equal(t, tt.wantMatch, response.CanCrossSeed)
			require.Equal(t, tt.wantLookups, sync.lookups)
			if tt.wantMatch {
				require.Len(t, response.Matches, 1)
				require.Equal(t, tt.wantMatchType, response.Matches[0].MatchType)
			} else {
				require.Empty(t, response.Matches)
			}
		})
	}
}
