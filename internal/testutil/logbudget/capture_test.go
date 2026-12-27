// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package logbudget

import (
	"io"
	"strings"
	"testing"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"
)

func TestCaptureHearsAGoroutineThatOutlivesAnEarlierCapture(t *testing.T) {
	stop, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		for {
			select {
			case <-stop:
				return
			default:
				log.Warn().Msg("from the background")
			}
		}
	}()
	defer func() {
		close(stop)
		<-stopped
	}()

	for range 50 {
		t.Run("capture", func(t *testing.T) {
			lines := Capture(t, zerolog.WarnLevel)
			log.Warn().Msg("from the test")
			require.Equal(t, 1, strings.Count(lines.String(), "from the test"))
		})
	}
}

func TestOverlappingCapturesEachKeepTheirLevel(t *testing.T) {
	warnings := Capture(t, zerolog.WarnLevel)
	lines := Count(t, func() {
		log.Debug().Msg("detail")
		log.Warn().Msg("problem")
	})

	require.Equal(t, Lines{{Level: "debug", Message: "detail"}: 1, {Level: "warn", Message: "problem"}: 1}, lines)
	require.JSONEq(t, `{"level":"warn","message":"problem"}`, warnings.String())

	warnings.Reset()
	log.Warn().Msg("after the inner capture ended")
	require.JSONEq(t, `{"level":"warn","message":"after the inner capture ended"}`, warnings.String())
}

func TestCountHearsLinesAfterCodeReplacedTheLogger(t *testing.T) {
	log.Logger = zerolog.New(io.Discard)

	require.Equal(t, 1, Count(t, func() { log.Debug().Msg("detail") }).Message("detail"))
}

func TestAParallelTestCannotReadTheLog(t *testing.T) {
	readers := map[string]func(t *testing.T){
		"Capture": func(t *testing.T) { t.Helper(); Capture(t, zerolog.WarnLevel) },
		"Watch":   func(t *testing.T) { t.Helper(); Watch(t, func(zerolog.Level, string) {}) },
		"Silence": func(t *testing.T) { t.Helper(); Silence(t) },
		"Count":   func(t *testing.T) { t.Helper(); Count(t, func() {}) },
	}
	for name, read := range readers {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			require.Panics(t, func() { read(t) })
		})
	}
}
