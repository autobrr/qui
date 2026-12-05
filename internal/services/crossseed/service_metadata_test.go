// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/services/metadata"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

func TestMetadataCredentialsFingerprint_IsOneWay(t *testing.T) {
	t.Parallel()

	fingerprint := metadataCredentialsFingerprint("api-key", "1234")

	require.Len(t, fingerprint, 64)
	require.NotContains(t, fingerprint, "api-key")
	require.NotContains(t, fingerprint, "1234")
	require.Equal(t, fingerprint, metadataCredentialsFingerprint("api-key", "1234"))
	require.NotEqual(t, fingerprint, metadataCredentialsFingerprint("api-key", "5678"))
}

func TestGetMetadataService_SkipsCredentialLoadWhenRevisionUnchanged(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	revision := time.Date(2026, time.April, 11, 12, 0, 0, 0, time.UTC)
	loaderCalls := 0
	svc := testService(t, Parts{
		MetadataCredsRevision: func(context.Context) (time.Time, error) {
			return revision, nil
		},
		MetadataCredentials: func(context.Context) (string, string, error) {
			loaderCalls++
			return "", "", nil
		},
	})
	svc.metadataService = metadata.NewService("", "", testutil.NoNetwork{})
	svc.metadataCredsRevision = revision

	got := svc.getMetadataService(ctx)

	require.NotNil(t, got)
	require.Equal(t, 0, loaderCalls)
}

func TestGetMetadataService_RefreshesServiceWhenRevisionChanges(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	oldRevision := time.Date(2026, time.April, 10, 12, 0, 0, 0, time.UTC)
	newRevision := oldRevision.Add(time.Hour)
	oldService := metadata.NewService("", "", testutil.NoNetwork{})
	loaderCalls := 0
	svc := testService(t, Parts{
		MetadataCredsRevision: func(context.Context) (time.Time, error) {
			return newRevision, nil
		},
		MetadataCredentials: func(context.Context) (string, string, error) {
			loaderCalls++
			return "api-key", "1234", nil
		},
	})
	svc.metadataService = oldService
	svc.metadataCredsRevision = oldRevision

	got := svc.getMetadataService(ctx)

	require.NotNil(t, got)
	require.NotSame(t, oldService, got)
	require.True(t, got.HasTVDB())
	require.Equal(t, 1, loaderCalls)
	require.Equal(t, newRevision, svc.metadataCredsRevision)
	require.Equal(t, metadataCredentialsFingerprint("api-key", "1234"), svc.metadataCredsFingerprint)
}

func TestGetMetadataService_DoesNotReplaceNewerCachedRevisionWithOlderSnapshot(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	olderRevision := time.Date(2026, time.April, 10, 12, 0, 0, 0, time.UTC)
	newerRevision := olderRevision.Add(time.Hour)
	newerService := metadata.NewService("newer-api-key", "9999", testutil.NoNetwork{})
	loaderCalls := 0
	svc := testService(t, Parts{
		MetadataCredsRevision: func(context.Context) (time.Time, error) {
			return olderRevision, nil
		},
		MetadataCredentials: func(context.Context) (string, string, error) {
			loaderCalls++
			return "older-api-key", "1234", nil
		},
	})
	svc.metadataService = newerService
	svc.metadataCredsRevision = newerRevision
	svc.metadataCredsFingerprint = metadataCredentialsFingerprint("newer-api-key", "9999")

	got := svc.getMetadataService(ctx)

	require.Same(t, newerService, got)
	require.Equal(t, 1, loaderCalls)
	require.Equal(t, newerRevision, svc.metadataCredsRevision)
	require.Equal(t, metadataCredentialsFingerprint("newer-api-key", "9999"), svc.metadataCredsFingerprint)
	require.True(t, got.HasTVDB())
}

type tvMazeTransport struct{}

func (tvMazeTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	recorder := httptest.NewRecorder()
	body := `{"id":1}`
	if strings.HasSuffix(r.URL.Path, "/episodes") {
		body = `[{"season":1},{"season":1},{"season":1}]`
	}
	_, _ = recorder.WriteString(body)
	return recorder.Result(), nil
}

func TestSeasonTotalComesFromTVMazeOnlyWhenSonarrHasNone(t *testing.T) {
	t.Parallel()
	for _, tt := range []struct{ sonarr, want int }{{sonarr: 5, want: 5}, {sonarr: 0, want: 3}} {
		svc := testService(t, Parts{
			Arr: &spyARRLookupService{seasonResult: &arr.SeasonEpisodeTotalResult{TotalEpisodes: tt.sonarr}},
		})
		svc.metadataService = metadata.NewService("", "", tvMazeTransport{})
		season := svc.lookupSeasonPackEpisodeTotal(t.Context(), packShow, svc.matcher().parseSeasonPackName(packShow))

		require.Equal(t, seasonLookup{total: tt.want, fromSonarr: true}, season)
	}
}

func TestGetMetadataService_WritesAFailedCredentialLoadAtDebugOncePerSpell(t *testing.T) {
	loadErr := errors.New("database is locked")
	for _, tt := range []struct {
		name     string
		message  string
		failRead func(*bool) Parts
	}{
		{
			name:    "credential revision",
			message: "metadata: failed to load TVDB credential revision, using existing service",
			failRead: func(failing *bool) Parts {
				return Parts{MetadataCredsRevision: func(context.Context) (time.Time, error) {
					if *failing {
						return time.Time{}, loadErr
					}
					return time.Time{}, nil
				}}
			},
		},
		{
			name:    "credentials",
			message: "metadata: failed to load TVDB credentials, using existing service",
			failRead: func(failing *bool) Parts {
				return Parts{
					MetadataCredsRevision: func(context.Context) (time.Time, error) { return time.Unix(1, 0), nil },
					MetadataCredentials: func(context.Context) (string, string, error) {
						if *failing {
							return "", "", loadErr
						}
						return "", "", nil
					},
				}
			},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			failing := true
			svc := testService(t, tt.failRead(&failing))
			existing := metadata.NewService("", "", testutil.NoNetwork{})
			svc.metadataService = existing
			checks := func() {
				for range 4 {
					require.Same(t, existing, svc.getMetadataService(t.Context()))
				}
			}

			lines := logbudget.Count(t, checks)
			require.Equal(t, logbudget.Lines{{Level: "debug", Message: tt.message}: 1, {Level: "trace", Message: tt.message}: 3}, lines)

			failing = false
			svc.getMetadataService(t.Context())
			failing = true
			svc.metadataService, svc.metadataCredsRevision = existing, time.Time{}
			require.Equal(t, 1, logbudget.Count(t, checks)[logbudget.Line{Level: "debug", Message: tt.message}], "a failure after a load that worked is new")
		})
	}
}
