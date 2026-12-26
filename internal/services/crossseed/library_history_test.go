// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"sync"

	"github.com/autobrr/qui/internal/services/runhistory"
)

type collectedResults struct {
	mu      sync.Mutex
	results []runhistory.Result
}

func (c *collectedResults) Add(_ context.Context, results ...runhistory.Result) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.results = append(c.results, results...)
}

func (*collectedResults) Progressed(context.Context) {}

func (*collectedResults) Commit(context.Context) bool { return true }

func (*collectedResults) Close(context.Context) {}

func (c *collectedResults) all() []runhistory.Result {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]runhistory.Result(nil), c.results...)
}

func searchResultsOf(state *searchRunState) []runhistory.Result {
	return state.history.(*collectedResults).all()
}
