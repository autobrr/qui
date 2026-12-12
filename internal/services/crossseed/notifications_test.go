// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/notifications"
)

func TestWebhookApplyNotifiesOnBlankErrorWithoutResults(t *testing.T) {
	t.Parallel()

	notifier := &recordingNotifier{}
	service := testService(t, Parts{Notifier: notifier})

	service.notifyWebhookApply(t.Context(), &AutobrrApplyRequest{}, nil, errors.New(" \t "), time.Now())

	events := notifier.Events()
	require.Len(t, events, 1)
	require.Equal(t, notifications.EventCrossSeedWebhookFailed, events[0].Type)
	require.Equal(t, "cross-seed webhook apply failed", events[0].ErrorMessage)
}
