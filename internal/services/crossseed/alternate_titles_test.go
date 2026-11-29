// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/releases"
	"github.com/autobrr/qui/pkg/stringutils"
)

var alternateTitlesMatcher = matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}

type fakeAlternateTitles struct {
	mu          sync.Mutex
	titles      map[string][]string
	seasons     map[string][]int
	cached      bool
	down        bool
	partial     bool
	hangs       bool
	takes       time.Duration
	failsOn     func(title string) bool
	searchFails bool
	asked       []HeldRelease
	askedAt     []time.Time
}

func (f *fakeAlternateTitles) AlternateTitles(ctx context.Context, held HeldRelease) (AlternateTitles, error) {
	f.mu.Lock()
	hangs, takes := f.hangs, f.takes
	f.mu.Unlock()
	if hangs {
		<-ctx.Done()
		return AlternateTitles{Requested: true}, ctx.Err()
	}
	<-time.After(takes)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, held)
	f.askedAt = append(f.askedAt, time.Now())
	if f.down || f.failsOn != nil && f.failsOn(held.Title) {
		return AlternateTitles{Requested: true}, errors.New("source down")
	}
	if f.searchFails {
		return AlternateTitles{Requested: true}, ErrTitleUnanswered
	}
	return AlternateTitles{Titles: f.titles[held.Title], Seasons: f.seasons, Requested: !f.cached, Incomplete: f.partial}, nil
}

func (f *fakeAlternateTitles) askedReleases() []HeldRelease {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.asked)
}

func (f *fakeAlternateTitles) askTimes() []time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.askedAt)
}

func (f *fakeAlternateTitles) askedTitles() []string {
	asked := f.askedReleases()
	titles := make([]string, len(asked))
	for i, held := range asked {
		titles[i] = held.Title
	}
	return titles
}

func (f *fakeAlternateTitles) set(change func(f *fakeAlternateTitles)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change(f)
}

func holdName(a *alternateTitleIndex, name string, addedOn int64) *heldTitle {
	read := alternateTitlesMatcher.readName(name)
	return a.hold(read, alternateTitlesMatcher.titleKeys(read), name, addedOn)
}

func holdNames(a *alternateTitleIndex, title string, count int) {
	for i := range count {
		holdName(a, fmt.Sprintf("%s %s S01E01 1080p WEB-DL H.264-GRP", title, strings.Repeat("x", i+1)), 1)
	}
}

func runAlternateTitles(t *testing.T, sources ...AlternateTitleSource) *alternateTitleIndex {
	t.Helper()
	a := newAlternateTitleIndex(sources, func() bool { return false })
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		a.run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	return a
}

func TestAlternateTitlesAskOneTitleASecond(t *testing.T) {
	for _, down := range []bool{false, true} {
		t.Run(fmt.Sprintf("down %t", down), func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				cached, source := &fakeAlternateTitles{cached: true}, &fakeAlternateTitles{down: down}
				a := runAlternateTitles(t, source, cached)
				started := time.Now()
				for i := range sourceFailuresInARow {
					holdName(a, fmt.Sprintf("Lantern Ward %c S01E01 1080p WEB-DL H.264-GRP", 'A'+i), 1)
				}

				time.Sleep(time.Minute)
				synctest.Wait()

				askedAt := source.askTimes()
				require.Len(t, askedAt, sourceFailuresInARow)
				for i, at := range askedAt[1:] {
					require.Equal(t, time.Second, at.Sub(askedAt[i]))
				}
				require.Equal(t, []time.Time{started, started, started}, cached.askTimes(), "an answer from a cache does not wait")
			})
		})
	}
}

func TestAlternateTitlesAskOncePerTitle(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{}
		a := runAlternateTitles(t, source)
		for i, name := range []string{
			"Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP",
			"Lantern Ward S01E02 2160p WEB-DL H.265-OTHER",
			"Copper.Fjord.2019.1080p.BluRay.x264-GRP",
			"Copper.Fjord.2024.1080p.BluRay.x264-GRP",
		} {
			holdName(a, name, int64(i))
		}
		time.Sleep(time.Hour)
		synctest.Wait()
		holdName(a, "Lantern.Ward.S01E03.1080p.WEB-DL.H.264-GRP", 9)
		time.Sleep(time.Hour)
		synctest.Wait()

		require.ElementsMatch(t, []HeldRelease{
			{TorrentName: "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", Title: "Lantern Ward", ContentType: "tv"},
			{TorrentName: "Copper.Fjord.2019.1080p.BluRay.x264-GRP", Title: "Copper Fjord", Year: 2019, ContentType: "movie"},
			{TorrentName: "Copper.Fjord.2024.1080p.BluRay.x264-GRP", Title: "Copper Fjord", Year: 2024, ContentType: "movie"},
		}, source.askedReleases())
	})
}

func TestAlternateTitlesKeepTheTitlesOfEachSource(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		first := &fakeAlternateTitles{titles: map[string][]string{"Lantern Ward": {"Lantern Ward", "Laternenwache"}}}
		second := &fakeAlternateTitles{titles: map[string][]string{"Lantern Ward": {"Guardia Lanterna", "laternenwache"}}}
		a := runAlternateTitles(t, first, second, &fakeAlternateTitles{down: true})
		title := holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		synctest.Wait()

		require.ElementsMatch(t, []string{"laternenwache", "guardia lanterna"}, a.of(title, 0))
		require.Equal(t, []*heldTitle{title}, a.namedByAny([]string{"nobody", "laternenwache"}, 0))
		require.Equal(t, []*heldTitle{title}, a.namedByAny([]string{"guardia lanterna", "laternenwache"}, 0))
		require.Empty(t, a.namedByAny([]string{"lantern ward"}, 0))
	})
}

func TestAlternateTitlesAskFailedTitlesAfterNewOnes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{failsOn: func(title string) bool { return title != "Copper Fjord" }}
		a := runAlternateTitles(t, source)
		holdNames(a, "Lantern Ward", 10)
		time.Sleep(6 * time.Hour)
		synctest.Wait()
		asked := len(source.askedTitles())

		holdName(a, "Copper.Fjord.2019.1080p.BluRay.x264-GRP", 1)
		time.Sleep(longestSourcePause)
		synctest.Wait()

		require.Equal(t, "Copper Fjord", source.askedTitles()[asked])
	})
}

func TestAlternateTitlesAskEachFailedTitleAfterItsOwnWait(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{failsOn: func(title string) bool { return title != "Amber Quay" }}
		a := runAlternateTitles(t, source)
		started := time.Now()
		holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		time.Sleep(time.Minute)
		synctest.Wait()
		holdName(a, "Amber.Quay.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		time.Sleep(alternateTitleRetry - 2*time.Minute)
		synctest.Wait()
		holdName(a, "Copper.Fjord.2019.1080p.BluRay.x264-GRP", 1)
		gone := holdName(a, "Quiet.Harbor.2020.1080p.BluRay.x264-GRP", 1)
		time.Sleep(10 * time.Second)
		synctest.Wait()
		source.set(func(f *fakeAlternateTitles) { f.failsOn = nil })
		a.drop(gone)
		time.Sleep(time.Hour)
		synctest.Wait()

		asked, askedAt := source.askedReleases(), source.askTimes()
		require.Len(t, asked, 6, "the title that left is not asked again")
		require.Equal(t, "Lantern Ward", asked[4].Title)
		require.Equal(t, alternateTitleRetry, askedAt[4].Sub(started))
		require.Equal(t, "Copper Fjord", asked[5].Title)
		require.GreaterOrEqual(t, askedAt[5].Sub(started), 2*alternateTitleRetry-time.Minute)
	})
}

func TestAlternateTitlesCatchUpWhenASearchFailsTwice(t *testing.T) {
	for name, down := range map[string]bool{"new title": false, "after an outage": true} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				source := &fakeAlternateTitles{searchFails: true, down: down}
				a := runAlternateTitles(t, source)
				holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
				synctest.Wait()
				if down {
					source.set(func(f *fakeAlternateTitles) { f.down = false })
					time.Sleep(alternateTitleRetry)
					synctest.Wait()
				}
				require.False(t, a.caughtUp(string(releases.ContentTypeTV)))

				time.Sleep(alternateTitleRetry)
				synctest.Wait()
				require.True(t, a.caughtUp(string(releases.ContentTypeTV)))

				holdName(a, "Copper.Fjord.S01E01.1080p.WEB-DL.H.264-GRP", 1)
				time.Sleep(time.Minute)
				synctest.Wait()
				require.False(t, a.caughtUp(string(releases.ContentTypeTV)), "the first failed search of another title")

				source.set(func(f *fakeAlternateTitles) { f.down = true })
				time.Sleep(alternateTitleRetry)
				synctest.Wait()
				require.False(t, a.caughtUp(string(releases.ContentTypeTV)), "an outage after a failed search")
			})
		})
	}
}

func TestAlternateTitlesAskAgainAfterAnIncompleteAnswer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{partial: true, titles: map[string][]string{"Lantern Ward": {"Laternenwache"}}}
		a := runAlternateTitles(t, source)
		started := time.Now()
		title := holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		holdNames(a, "Amber Quay", 9)
		time.Sleep(time.Minute)
		synctest.Wait()
		require.Len(t, source.askTimes(), 10, "a source that answers is not paused")
		require.Equal(t, []string{"laternenwache"}, a.of(title, 0))

		source.set(func(f *fakeAlternateTitles) { f.failsOn = func(string) bool { return true } })
		time.Sleep(time.Minute)
		synctest.Wait()
		holdName(a, "Copper.Fjord.2019.1080p.BluRay.x264-GRP", 1)
		time.Sleep(time.Minute)
		synctest.Wait()
		source.set(func(f *fakeAlternateTitles) {
			f.failsOn, f.partial = nil, false
			f.titles["Lantern Ward"] = []string{"Laternenwache", "Wachlaterne"}
		})
		time.Sleep(incompleteAnswerRetry - 4*time.Minute)
		synctest.Wait()
		require.Len(t, source.askTimes(), 12, "a title that failed waits less than one with an incomplete answer")
		require.Equal(t, "Copper Fjord", source.askedReleases()[11].Title)

		time.Sleep(10 * time.Minute)
		synctest.Wait()
		require.Len(t, source.askTimes(), 22)
		require.Equal(t, incompleteAnswerRetry, source.askTimes()[12].Sub(started))
		require.Equal(t, []string{"laternenwache", "wachlaterne"}, a.of(title, 0))

		time.Sleep(3 * incompleteAnswerRetry)
		synctest.Wait()
		require.Len(t, source.askTimes(), 22, "a complete answer is final")
	})
}

func TestAlternateTitlesOweNothingForATitleThatLeft(t *testing.T) {
	for name, source := range map[string]*fakeAlternateTitles{"asked": {hangs: true}, "failed": {down: true}} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				a := runAlternateTitles(t, source)
				title := holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
				synctest.Wait()
				require.False(t, a.caughtUp(string(releases.ContentTypeTV)))

				a.drop(title)
				require.True(t, a.caughtUp(string(releases.ContentTypeTV)))
			})
		})
	}
}

func TestAlternateTitlesLogOneLineForTheRetriesOfAnHour(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const titles = 100
		source := &fakeAlternateTitles{partial: true, takes: 300 * time.Millisecond, titles: map[string][]string{}}
		for i := range titles {
			source.titles["Lantern Ward "+strings.Repeat("x", i+1)] = []string{"Laternenwache"}
		}
		a := runAlternateTitles(t, source)
		holdNames(a, "Lantern Ward", titles)
		time.Sleep(time.Hour)
		synctest.Wait()

		lines := logbudget.Count(t, func() {
			source.set(func(f *fakeAlternateTitles) { f.takes, f.partial = 0, false })
			time.Sleep(2 * incompleteAnswerRetry)
			synctest.Wait()
		})

		require.Len(t, source.askTimes(), 2*titles)
		require.Equal(t, 1, lines[logbudget.Line{Level: "debug", Message: "crossseed: alternate titles fetched for Held titles"}])
	})
}

func TestAlternateTitlesPauseASourceThatIsDown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const titles = 500
		good, down := &fakeAlternateTitles{cached: true}, &fakeAlternateTitles{}
		a := runAlternateTitles(t, good, down)
		holdName(a, "Copper.Fjord.2019.1080p.BluRay.x264-GRP", 1)
		time.Sleep(time.Minute)
		synctest.Wait()
		require.Len(t, down.askTimes(), 1)

		down.set(func(f *fakeAlternateTitles) { f.down = true })
		pauses := logbudget.Count(t, func() {
			holdNames(a, "Lantern Ward", titles)
			time.Sleep(3 * time.Hour)
			synctest.Wait()
		})
		require.Len(t, good.askTimes(), titles+1, "the other source still answers")
		asked := down.askTimes()[1:]
		waits := make([]time.Duration, len(asked)-1)
		for i := range waits {
			waits[i] = asked[i+1].Sub(asked[i]).Round(time.Minute)
		}
		require.Equal(t, []time.Duration{0, 0, time.Minute, 2 * time.Minute, 4 * time.Minute, 8 * time.Minute, 15 * time.Minute, 15 * time.Minute}, waits[:8])
		for _, wait := range waits[8:] {
			require.Equal(t, longestSourcePause, wait)
		}
		message := "crossseed: Held titles pauses an Alternate-title source that fails"
		require.Equal(t, 1, pauses[logbudget.Line{Level: "warn", Message: message}])
		require.Equal(t, len(asked)-sourceFailuresInARow, pauses[logbudget.Line{Level: "trace", Message: message}])

		down.set(func(f *fakeAlternateTitles) { f.down = false })
		recovered := len(down.askTimes())
		time.Sleep(longestSourcePause + titles*time.Second + alternateTitleRetry)
		synctest.Wait()
		require.Len(t, down.askTimes(), recovered+titles, "a source that recovers answers for each title")

		down.set(func(f *fakeAlternateTitles) { f.down = true })
		again := len(down.askTimes())
		holdNames(a, "Amber Quay", titles)
		time.Sleep(30 * time.Second)
		synctest.Wait()
		require.Len(t, down.askTimes(), again+sourceFailuresInARow)
		time.Sleep(time.Minute)
		synctest.Wait()
		require.Len(t, down.askTimes(), again+sourceFailuresInARow+1, "the first pause is a minute again")
	})
}

func TestAlternateTitlesCountFailuresInARowPastCachedAnswers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{cached: true, failsOn: func(title string) bool { return len(title)%2 == 0 }}
		a := runAlternateTitles(t, source)
		holdNames(a, "Lantern Ward", 20)

		time.Sleep(30 * time.Second)
		synctest.Wait()

		failed := 0
		for _, title := range source.askedTitles() {
			if len(title)%2 == 0 {
				failed++
			}
		}
		require.Equal(t, sourceFailuresInARow, failed, "a cached answer does not show that the source is up")
	})
}

func TestAlternateTitlesForgetATitleThatNoTorrentHolds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{titles: map[string][]string{"Lantern Ward": {"Laternenwache"}, "Copper Fjord": {"Kupferfjord"}}}
		a := runAlternateTitles(t, source)
		first := holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		second := holdName(a, "Lantern.Ward.S01E02.1080p.WEB-DL.H.264-GRP", 1)
		synctest.Wait()
		queued := holdName(a, "Copper.Fjord.S01E01.1080p.WEB-DL.H.264-GRP", 1)
		a.drop(queued)
		time.Sleep(time.Minute)
		synctest.Wait()
		require.Equal(t, []string{"Lantern Ward"}, source.askedTitles(), "a title that left before its turn is not asked")

		a.drop(first)
		require.Equal(t, []*heldTitle{second}, a.namedByAny([]string{"laternenwache"}, 0))
		a.drop(second)
		require.Empty(t, a.namedByAny([]string{"laternenwache"}, 0))
		a.store(second, AlternateTitles{Titles: []string{"Wachlaterne"}})
		require.Empty(t, a.namedByAny([]string{"wachlaterne"}, 0), "an answer for a title that left during its fetch")

		holdName(a, "Lantern.Ward.S01E03.1080p.WEB-DL.H.264-GRP", 1)
		time.Sleep(time.Minute)
		synctest.Wait()
		require.Len(t, a.namedByAny([]string{"laternenwache"}, 0), 1)
	})
}

func TestAlternateTitlesWaitForTheBuildAndAskWithTheOldestName(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		source := &fakeAlternateTitles{}
		building := true
		a := newAlternateTitleIndex([]AlternateTitleSource{source}, func() bool { return building })
		go a.run(t.Context())
		holdName(a, "Lantern.Ward.S01E05.1080p.WEB-DL.H.264-GRP", 20)
		synctest.Wait()
		require.Empty(t, source.askedReleases())
		holdName(a, "Lantern.Ward.S01E04.1080p.WEB-DL.H.264-GRP", 10)
		holdName(a, "Lantern.Ward.S01E03.1080p.WEB-DL.H.264-GRP", 10)
		holdName(a, "Lantern.Ward.S01E06.1080p.WEB-DL.H.264-GRP", 30)
		synctest.Wait()
		building = false
		a.wakeRun()
		synctest.Wait()

		require.Len(t, source.askedReleases(), 1)
		require.Equal(t, "Lantern.Ward.S01E03.1080p.WEB-DL.H.264-GRP", source.askedReleases()[0].TorrentName)
	})
}

func TestAlternateTitlesWithoutASourceHoldNothing(t *testing.T) {
	a := newAlternateTitleIndex(nil, nil)

	require.Nil(t, holdName(a, "Lantern.Ward.S01E01.1080p.WEB-DL.H.264-GRP", 1))
	require.Empty(t, a.of(nil, 0))
	a.drop(nil)
}
