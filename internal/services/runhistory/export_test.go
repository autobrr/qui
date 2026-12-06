// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory

import (
	"context"

	"github.com/autobrr/qui/internal/models/runresultstore"
)

func RecordInto(save func(ctx context.Context, results int) error) *Recorder {
	return RecordAnnounced(save, func() {})
}

func RecordAnnounced(save func(ctx context.Context, results int) error, publish func()) *Recorder {
	return &Recorder{
		kind:  RSS,
		runID: 1,
		save: func(ctx context.Context, rows []runresultstore.Row) error {
			return save(ctx, len(rows))
		},
		prune:   func(context.Context) error { return nil },
		publish: publish,
	}
}

func (r *Recorder) Ticking() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.timer != nil
}
