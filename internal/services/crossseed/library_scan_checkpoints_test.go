// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"math"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestLibraryScanHistory_KeepsASettledSourceBeforeTheNextOneSearches(t *testing.T) {
	const results, sources = "INSERT INTO run_results", "INSERT INTO cross_seed_search_run_sources"
	for name, tt := range map[string]struct {
		save   string
		lost   int32
		movies models.SearchSourceState
		kept   int
	}{
		"every save works":                    {movies: models.SearchSourceCompleted, kept: 1},
		"one save of its results is lost":     {save: results, lost: 1, movies: models.SearchSourceCompleted, kept: 1},
		"one save of its state is lost":       {save: sources, lost: 1, movies: models.SearchSourceCompleted, kept: 1},
		"no save of its results works so far": {save: results, lost: math.MaxInt32, movies: models.SearchSourceSearching},
	} {
		t.Run(name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Empty", "TV")
			r.hold("Movies", "Movie1")
			r.hold("TV", "Show1")
			var losing atomic.Int32
			db := sourceStatementDB{Querier: r.db, seen: new(atomic.Int32), lose: func(query string) error {
				if strings.Contains(query, tt.save) && losing.Load() > 0 {
					losing.Add(-1)
					return errors.New("database is locked")
				}
				return nil
			}}
			store, err := models.NewCrossSeedStore(db, make([]byte, 32))
			require.NoError(t, err)
			r.parts.CrossSeedStore, r.parts.Settings, r.parts.RunHistory = store, store, runhistory.New(db, nil)
			r.start(string(experimental.MultiInstanceLibraryScan))
			r.stopRunAtEnd(t)
			stored := map[string][]models.SearchRunSource{}
			kept := map[string]int{}
			look := func(at string) {
				list, err := r.svc.ListSearchRuns(context.Background(), 0, models.CrossSeedRunFilterAll, 1, 0)
				if err != nil || len(list.Runs) == 0 {
					return
				}
				page, err := r.svc.SearchRunResults(context.Background(), list.Runs[0].ID, runhistory.Query{SourceID: r.clients["Movies"].id})
				if err != nil {
					return
				}
				stored[at], kept[at] = list.Runs[0].Sources, page.Total
			}
			r.sync.reading = func(instanceID int) error {
				if instanceID == r.clients["TV"].id && stored["reading TV"] == nil {
					look("reading TV")
				}
				return nil
			}
			r.site.during("Movie1", func() {
				look("Movie1")
				losing.Store(tt.lost)
			})
			r.site.during("Show1", func() {
				look("Show1")
				losing.Store(0)
			})

			end := r.scan("Movies", "Empty", "TV")

			require.Equal(t, models.SearchSourceNoMatches, stored["reading TV"][1].State, "stored before the next library is read")
			require.True(t, stored["Movie1"][0].State.Open(), "its last torrent is not done yet")
			require.Equal(t, tt.movies, stored["Show1"][0].State)
			require.Equal(t, tt.kept, kept["Show1"], "a stored end has its results")
			require.True(t, stored["Show1"][2].State.Open())
			require.Equal(t, models.SearchSourceCompleted, end.states()["Movies"])
		})
	}
}
