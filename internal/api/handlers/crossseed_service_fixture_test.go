// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/systemnotice"
	"github.com/autobrr/qui/internal/testutil"
)

func newCrossSeedService(t *testing.T, p crossseed.Parts) *crossseed.Service {
	t.Helper()
	if p.Instances == nil {
		p.Instances = noCrossSeedInstances{}
	}
	if p.Torznab == nil {
		p.Torznab = jackett.NewService(newTorznabStore(t))
		t.Cleanup(p.Torznab.Close)
	}
	if p.ProgramRunner == nil {
		p.ProgramRunner = externalprograms.NewService(nil, nil, nil)
	}
	if p.Notifier == nil {
		p.Notifier = dropsCrossSeedNotices{}
	}
	if p.SystemNotices == nil {
		p.SystemNotices = systemnotice.New(p.Notifier)
	}
	if p.HelperTorrents == nil {
		p.HelperTorrents = noCrossSeedHelpers{}
	}
	if p.Activity == nil {
		p.Activity = activity.NopPublisher{}
	}
	if p.MetadataCredsRevision == nil {
		p.MetadataCredsRevision = func(context.Context) (time.Time, error) { return time.Time{}, nil }
	}
	if p.MetadataCredentials == nil {
		p.MetadataCredentials = func(context.Context) (string, string, error) { return "", "", nil }
	}
	if p.MetadataTransport == nil {
		p.MetadataTransport = testutil.NoNetwork{}
	}
	if p.GazelleRoute == nil {
		p.GazelleRoute = func(gazellemusic.Site) gazellemusic.Route {
			return gazellemusic.Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.NoNetwork{}}
		}
	}
	return crossseed.NewService(p)
}

func gazelleSiteAt(baseURL string) func(gazellemusic.Site) gazellemusic.Route {
	return func(gazellemusic.Site) gazellemusic.Route {
		return gazellemusic.Route{BaseURL: baseURL, Transport: http.DefaultTransport}
	}
}

type noCrossSeedInstances struct{}

func (noCrossSeedInstances) Get(context.Context, int) (*models.Instance, error) {
	return nil, models.ErrInstanceNotFound
}

func (noCrossSeedInstances) List(context.Context) ([]*models.Instance, error) { return nil, nil }

type dropsCrossSeedNotices struct{}

func (dropsCrossSeedNotices) Notify(context.Context, notifications.Event) {}

type noCrossSeedHelpers struct{}

func (noCrossSeedHelpers) IsHelper(int, string) bool { return false }
