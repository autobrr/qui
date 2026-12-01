// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/internal/update"
	"github.com/autobrr/qui/pkg/version"
)

func TestUpdateChannelSwitchesTheUpdateCheckAndKeepsTheChoice(t *testing.T) {
	store := models.NewUpdateSettingsStore(testdb.NewMigratedSQLite(t, "update-channel"))
	service := update.NewService(zerolog.Nop(), false, "v1.37.2", "qui-test", version.ChannelStable)
	handler := NewUpdateChannelHandler(store, service, version.ChannelStable)

	get := httptest.NewRecorder()
	handler.Get(get, httptest.NewRequest(http.MethodGet, "/api/update-channel", nil))
	require.Equal(t, http.StatusOK, get.Code)
	require.JSONEq(t, `{"channel":"stable","buildChannel":"stable"}`, get.Body.String())

	put := httptest.NewRecorder()
	handler.Update(put, httptest.NewRequest(http.MethodPut, "/api/update-channel", strings.NewReader(`{"channel":"nightly"}`)))
	require.Equal(t, http.StatusOK, put.Code)
	require.JSONEq(t, `{"channel":"nightly","buildChannel":"stable"}`, put.Body.String())

	stored, err := store.Channel(t.Context())
	require.NoError(t, err)
	require.Equal(t, version.ChannelNightly, stored)
	require.Equal(t, version.ChannelNightly, service.Channel())
}

func TestUpdateChannelRefusesAnUnknownChannel(t *testing.T) {
	store := models.NewUpdateSettingsStore(testdb.NewMigratedSQLite(t, "update-channel-unknown"))
	service := update.NewService(zerolog.Nop(), false, "v1.37.2", "qui-test", version.ChannelStable)
	handler := NewUpdateChannelHandler(store, service, version.ChannelStable)

	put := httptest.NewRecorder()
	handler.Update(put, httptest.NewRequest(http.MethodPut, "/api/update-channel", strings.NewReader(`{"channel":"beta"}`)))
	require.Equal(t, http.StatusBadRequest, put.Code)
	require.Equal(t, version.ChannelStable, service.Channel())
}
