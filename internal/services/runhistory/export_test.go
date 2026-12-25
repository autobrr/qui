// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory

import (
	"context"
	"errors"

	"github.com/autobrr/qui/internal/models/runresultstore"
)

func (r *Recorder) AddWithLostReply(ctx context.Context, result Result) {
	save := r.save
	r.save = func(ctx context.Context, rows []runresultstore.Row) error {
		if err := save(ctx, rows); err != nil || r.closed {
			return err
		}
		return errors.New("lost append acknowledgement")
	}
	r.Add(ctx, result)
	r.mu.Lock()
	defer r.mu.Unlock()
	r.flush(ctx)
}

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

func (r *Recorder) BySource() *Recorder {
	r.bySource = true
	return r
}

func (r *Recorder) Ticking() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.timer != nil
}
