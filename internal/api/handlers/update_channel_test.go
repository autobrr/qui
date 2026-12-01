// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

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

type heldChannelStore struct {
	mu      sync.Mutex
	saved   version.Channel
	writes  int
	release chan struct{}
}

func (s *heldChannelStore) SetChannel(_ context.Context, channel version.Channel) error {
	s.mu.Lock()
	s.saved = channel
	s.writes++
	first := s.writes == 1
	s.mu.Unlock()
	if first {
		<-s.release
	}
	return nil
}

func TestUpdateChannelOverlappingSavesLeaveTheSavedChannelRunning(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := &heldChannelStore{release: make(chan struct{})}
		service := update.NewService(zerolog.Nop(), false, "v1.37.2", "qui-test", version.ChannelStable)
		handler := NewUpdateChannelHandler(store, service, version.ChannelStable)
		save := func(channel string) {
			handler.Update(httptest.NewRecorder(), httptest.NewRequest(http.MethodPut, "/api/update-channel", strings.NewReader(`{"channel":"`+channel+`"}`)))
		}

		var saves sync.WaitGroup
		saves.Go(func() { save("nightly") })
		synctest.Wait()
		saves.Go(func() { save("stable") })
		synctest.Wait()
		close(store.release)
		saves.Wait()

		require.Equal(t, store.saved, service.Channel())
	})
}

func TestUpdateChannelCanceledSaveLeavesTheQueueAndKeepsTheSlotHeld(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := &heldChannelStore{release: make(chan struct{})}
		service := update.NewService(zerolog.Nop(), false, "v1.37.2", "qui-test", version.ChannelStable)
		handler := NewUpdateChannelHandler(store, service, version.ChannelStable)
		save := func(ctx context.Context, channel string) {
			request := httptest.NewRequestWithContext(ctx, http.MethodPut, "/api/update-channel", strings.NewReader(`{"channel":"`+channel+`"}`))
			handler.Update(httptest.NewRecorder(), request)
		}

		var saves sync.WaitGroup
		saves.Go(func() { save(t.Context(), "nightly") })
		synctest.Wait()

		canceled, cancel := context.WithCancel(t.Context())
		cancel()
		returned := make(chan struct{})
		saves.Go(func() {
			save(canceled, "stable")
			close(returned)
		})
		synctest.Wait()
		canceledLeftTheQueue := false
		select {
		case <-returned:
			canceledLeftTheQueue = true
		default:
		}

		saves.Go(func() { save(t.Context(), "stable") })
		synctest.Wait()
		store.mu.Lock()
		writesWhileHeld := store.writes
		store.mu.Unlock()

		close(store.release)
		saves.Wait()
		require.True(t, canceledLeftTheQueue, "a canceled save still waits for the save slot")
		require.Equal(t, 1, writesWhileHeld, "a save ran while the first save held the slot")
		require.Equal(t, 2, store.writes)
		require.Equal(t, version.ChannelStable, service.Channel())
	})
}
