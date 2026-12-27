// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package logbudget

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
)

const probe = "logbudget: does the global logger still write here"

var output = &sinks{}

func init() {
	log.Logger = zerolog.New(output)
}

type Log struct {
	level zerolog.Level
	mu    sync.Mutex
	buf   bytes.Buffer
}

func Capture(t testing.TB, level zerolog.Level) *Log {
	t.Helper()
	l := &Log{level: level}
	t.Cleanup(listen(t, l, level))
	return l
}

func (l *Log) WriteLevel(level zerolog.Level, line []byte) (int, error) {
	if level < l.level {
		return len(line), nil
	}
	return l.Write(line)
}

func (l *Log) Write(line []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(line)
}

func (l *Log) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func (l *Log) Reset() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.buf.Reset()
}

func Watch(t testing.TB, see func(level zerolog.Level, message string)) {
	t.Helper()
	t.Cleanup(listen(t, watcher(see), zerolog.TraceLevel))
}

type watcher func(level zerolog.Level, message string)

func (w watcher) WriteLevel(level zerolog.Level, line []byte) (int, error) {
	var read entry
	if err := json.Unmarshal(line, &read, jsontext.AllowDuplicateNames(true)); err != nil {
		return 0, err
	}
	w(level, read.Message)
	return len(line), nil
}

func (w watcher) Write(line []byte) (int, error) {
	return w.WriteLevel(zerolog.NoLevel, line)
}

func Silence(t testing.TB) {
	t.Helper()
	panicInParallelTest(t)
	previous := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.Disabled)
	t.Cleanup(func() { zerolog.SetGlobalLevel(previous) })
}

func panicInParallelTest(t testing.TB) {
	t.Helper()
	t.Setenv("QUI_LOG_CAPTURE_NEEDS_A_SERIAL_TEST", "1")
}

func listen(t testing.TB, to zerolog.LevelWriter, level zerolog.Level) (stop func()) {
	t.Helper()
	panicInParallelTest(t)
	previous := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(min(previous, level))
	output.probed.Store(false)
	log.Log().Msg(probe)
	if !output.probed.Load() {
		log.Logger = zerolog.New(output)
	}
	added := &sink{to}
	output.change(func(open []*sink) []*sink { return append(open, added) })
	return func() {
		output.change(func(open []*sink) []*sink {
			return slices.DeleteFunc(open, func(s *sink) bool { return s == added })
		})
		zerolog.SetGlobalLevel(previous)
	}
}

type sink struct{ zerolog.LevelWriter }

type sinks struct {
	mu     sync.Mutex
	open   atomic.Pointer[[]*sink]
	probed atomic.Bool
}

func (s *sinks) change(edit func(open []*sink) []*sink) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var open []*sink
	if now := s.open.Load(); now != nil {
		open = slices.Clone(*now)
	}
	open = edit(open)
	s.open.Store(&open)
}

func (s *sinks) Write(line []byte) (int, error) {
	return s.WriteLevel(zerolog.NoLevel, line)
}

func (s *sinks) WriteLevel(level zerolog.Level, line []byte) (int, error) {
	if level == zerolog.NoLevel && bytes.Contains(line, []byte(probe)) {
		s.probed.Store(true)
		return len(line), nil
	}
	open := s.open.Load()
	if open == nil || len(*open) == 0 {
		return os.Stderr.Write(line)
	}
	for _, to := range *open {
		if _, err := to.WriteLevel(level, line); err != nil {
			return 0, err
		}
	}
	return len(line), nil
}
