// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"context"

	"github.com/rs/zerolog/log"
)

const ReasonReportsOff = "reports_off"

func (s *Service) Enabled(ctx context.Context) (bool, error) {
	return s.store.Enabled(ctx)
}

func (s *Service) SetEnabled(ctx context.Context, enabled bool) error {
	s.signInMu.Lock()
	defer s.signInMu.Unlock()
	if err := s.store.SetEnabled(ctx, enabled); err != nil {
		return err
	}
	if !enabled {
		s.dropSignInAttempt()
	}
	log.Info().Bool("enabled", enabled).Msg("Problem reports switched in Settings")
	return nil
}

func (s *Service) dropSignInAttempt() {
	if s.signIn != nil {
		s.signIn.cancel()
		s.signIn = nil
	}
}
