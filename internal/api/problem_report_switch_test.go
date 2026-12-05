// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/problemreport"
	"github.com/autobrr/qui/internal/testutil/fakebrrbin"
)

const problemReportsPrefix = "/api/problem-reports"

var storedDataRoutes = []routeKey{
	{http.MethodGet, problemReportsPrefix + "/"},
	{http.MethodDelete, problemReportsPrefix + "/{id}"},
	{http.MethodGet, problemReportsPrefix + "/sender"},
	{http.MethodDelete, problemReportsPrefix + "/sign-in"},
	{http.MethodPut, problemReportsPrefix + "/enabled"},
}

func switchBody(on bool) string {
	return `{"enabled":` + strconv.FormatBool(on) + `}`
}

func (rig *reportRig) setReportsOn(on bool) {
	rig.t.Helper()
	status, body := rig.call(http.MethodPut, problemReportsPrefix+"/enabled", switchBody(on))
	require.Equal(rig.t, http.StatusOK, status, body)
	assert.JSONEq(rig.t, switchBody(on), body)
}

func (rig *reportRig) applicationInfoSaysReportsOn() bool {
	rig.t.Helper()
	status, body := rig.call(http.MethodGet, "/api/application/info", "")
	require.Equal(rig.t, http.StatusOK, status, body)
	var info struct {
		ProblemReports bool `json:"problemReports"`
	}
	require.NoError(rig.t, json.Unmarshal([]byte(body), &info), body)
	return info.ProblemReports
}

func (rig *reportRig) reportRoutes() []routeKey {
	rig.t.Helper()
	var routes []routeKey
	require.NoError(rig.t, chi.Walk(rig.router, func(method, path string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if strings.HasPrefix(path, problemReportsPrefix) {
			routes = append(routes, routeKey{method, path})
		}
		return nil
	}))
	require.Len(rig.t, routes, 9)
	slices.SortFunc(routes, func(a, b routeKey) int {
		return slices.Index(reportRouteOrder, a) - slices.Index(reportRouteOrder, b)
	})
	return routes
}

var reportRouteOrder = []routeKey{
	{http.MethodGet, problemReportsPrefix + "/facts"},
	{http.MethodPost, problemReportsPrefix + "/"},
	{http.MethodGet, problemReportsPrefix + "/"},
	{http.MethodGet, problemReportsPrefix + "/sender"},
	{http.MethodPost, problemReportsPrefix + "/sign-in"},
	{http.MethodGet, problemReportsPrefix + "/sign-in"},
	{http.MethodPut, problemReportsPrefix + "/enabled"},
	{http.MethodDelete, problemReportsPrefix + "/{id}"},
	{http.MethodDelete, problemReportsPrefix + "/sign-in"},
}

func (rig *reportRig) callReportRoute(route routeKey, reportID string, facts problemreport.Facts, on bool) (int, string) {
	rig.t.Helper()
	switch route {
	case routeKey{http.MethodGet, problemReportsPrefix + "/facts"}:
		return rig.call(route.Method, problemReportsPrefix+"/facts?startedFrom=menu", "")
	case routeKey{http.MethodPost, problemReportsPrefix + "/"}:
		report := menuReport("Torrents vanish", facts, "none", nil)
		report["submissionId"] = "44444444-4444-4444-8444-444444444444"
		status, body := rig.do(rig.sendRequest(rig.t.Context(), nil, report, nil))
		return status, string(body)
	case routeKey{http.MethodPost, problemReportsPrefix + "/sign-in"}:
		return rig.call(route.Method, problemReportsPrefix+"/sign-in", `{"provider":"github"}`)
	case routeKey{http.MethodPut, problemReportsPrefix + "/enabled"}:
		return rig.call(route.Method, problemReportsPrefix+"/enabled", switchBody(on))
	}
	path := strings.TrimSuffix(strings.ReplaceAll(route.Path, "{id}", reportID), "/")
	return rig.call(route.Method, path, "")
}

func (rig *reportRig) seedReportAndSignIn() (string, problemreport.Facts) {
	rig.t.Helper()
	rig.fake.SignInInterval = 0.001
	id := rig.sendReport("55555555-5555-4555-8555-555555555555", "Uploads stall")
	rig.signIn("github", "someone")
	rig.fake.SignInInterval = 3600
	_, facts := rig.facts("startedFrom=menu")
	return id, facts
}

func TestProblemReportSwitchLeavesOnlyDeleteAndSignOutReachingBrrbin(t *testing.T) {
	rig := signInRig(t)
	reportID, facts := rig.seedReportAndSignIn()
	reachedOn := map[routeKey]bool{}
	for _, route := range rig.reportRoutes() {
		before := len(rig.fake.Requests())
		status, body := rig.callReportRoute(route, reportID, facts, true)
		require.Less(t, status, 300, "%s %s: %s", route.Method, route.Path, body)
		reachedOn[route] = len(rig.brrbinRequests(before)) > 0
	}
	assert.Equal(t, map[routeKey]bool{
		{http.MethodGet, problemReportsPrefix + "/facts"}:      false,
		{http.MethodPost, problemReportsPrefix + "/"}:          true,
		{http.MethodGet, problemReportsPrefix + "/"}:           true,
		{http.MethodGet, problemReportsPrefix + "/sender"}:     false,
		{http.MethodPost, problemReportsPrefix + "/sign-in"}:   true,
		{http.MethodGet, problemReportsPrefix + "/sign-in"}:    false,
		{http.MethodPut, problemReportsPrefix + "/enabled"}:    false,
		{http.MethodDelete, problemReportsPrefix + "/{id}"}:    true,
		{http.MethodDelete, problemReportsPrefix + "/sign-in"}: true,
	}, reachedOn, "with reports on, each route that talks to brrbin reaches the fake")

	reportID, facts = rig.seedReportAndSignIn()
	before := len(rig.fake.Requests())
	rig.setReportsOn(false)
	assert.Empty(t, rig.brrbinRequests(before), "turning reports off asks brrbin nothing")

	reachedOff := map[routeKey][]string{}
	for _, route := range rig.reportRoutes() {
		before := len(rig.fake.Requests())
		status, body := rig.callReportRoute(route, reportID, facts, false)
		for _, request := range rig.brrbinRequests(before) {
			reachedOff[route] = append(reachedOff[route], request.Method+" "+request.Path)
		}
		if slices.Contains(storedDataRoutes, route) {
			assert.Less(t, status, 300, "%s %s stays reachable: %s", route.Method, route.Path, body)
			continue
		}
		assert.Equal(t, http.StatusForbidden, status, "%s %s", route.Method, route.Path)
		assert.JSONEq(t, `{"error":"reports_off"}`, body, "%s %s", route.Method, route.Path)
	}
	assert.Equal(t, map[routeKey][]string{
		{http.MethodDelete, problemReportsPrefix + "/{id}"}:    {"DELETE /api/reports/" + reportID},
		{http.MethodDelete, problemReportsPrefix + "/sign-in"}: {"DELETE /api/report-sign-in"},
	}, reachedOff, "with reports off, only Delete and Sign out reach brrbin")
}

func TestProblemReportSwitchOffShowsSentReportsWithTheirStoredStatus(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	id := rig.sendReport("11111111-1111-4111-8111-111111111111", "Torrents vanish")
	rig.setReportsOn(false)
	rig.fake.SetStatus(id, fakebrrbin.Status{Status: "issue", Issue: &fakebrrbin.Issue{Number: 4321, URL: "https://github.com/autobrr/qui/issues/4321"}})

	before := len(rig.fake.Requests())
	reports := rig.sentReports()

	assert.Empty(t, rig.brrbinRequests(before))
	require.Len(t, reports, 1)
	assert.Equal(t, "received", reports[0].Status)
}

func TestProblemReportSwitchOffStopsAPendingSignIn(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	rig.fake.SignInInterval = 3600
	rig.startSignIn("github")
	require.Equal(t, problemreport.SignInState{State: problemreport.SignInPending}, rig.signInState())

	rig.setReportsOn(false)
	rig.setReportsOn(true)

	assert.Equal(t, problemreport.SignInState{State: problemreport.SignInExpired}, rig.signInState())
	assert.Equal(t, problemreport.Sender{Anonymous: true}, rig.sender())
}

func TestProblemReportSwitchInApplicationInfo(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	assert.True(t, rig.applicationInfoSaysReportsOn(), "a new install has reports on")

	rig.setReportsOn(false)
	assert.False(t, rig.applicationInfoSaysReportsOn())
	status, _ := rig.facts("startedFrom=menu")
	assert.Equal(t, http.StatusForbidden, status)

	rig.setReportsOn(true)
	assert.True(t, rig.applicationInfoSaysReportsOn())
	status, _ = rig.facts("startedFrom=menu")
	assert.Equal(t, http.StatusOK, status)
}

func TestProblemReportSwitchRefusesABodyWithoutEnabled(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	for _, body := range []string{"{}", `{"enabled":"no"}`, "not json"} {
		status, answer := rig.call(http.MethodPut, problemReportsPrefix+"/enabled", body)
		assert.Equal(t, http.StatusBadRequest, status, body)
		assert.NotContains(t, answer, "reports_off")
	}
	assert.True(t, rig.applicationInfoSaysReportsOn())
}

func TestProblemReportSwitchOffDuringASignInStartSaysReportsAreOff(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	received, release := rig.fake.HoldSignInStarts()
	t.Cleanup(release)
	started := make(chan int, 1)
	go func() {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, rig.srv.URL+problemReportsPrefix+"/sign-in", strings.NewReader(`{"provider":"github"}`))
		if err != nil {
			started <- 0
			return
		}
		req.AddCookie(rig.cookie)
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			started <- 0
			return
		}
		resp.Body.Close()
		started <- resp.StatusCode
	}()
	<-received

	rig.setReportsOn(false)
	release()

	assert.Equal(t, http.StatusForbidden, <-started)
	rig.setReportsOn(true)
	assert.Equal(t, problemreport.SignInState{State: problemreport.SignInExpired}, rig.signInState())
}

func TestProblemReportStoredListAsksBrrbinNothingWhileReportsAreOn(t *testing.T) {
	rig := newReportRig(t, reportRigOptions{})
	id := rig.sendReport("11111111-1111-4111-8111-111111111111", "Torrents vanish")
	rig.fake.SetStatus(id, fakebrrbin.Status{Status: "issue", Issue: &fakebrrbin.Issue{Number: 4321, URL: "https://github.com/autobrr/qui/issues/4321"}})

	before := len(rig.fake.Requests())
	status, body := rig.call(http.MethodGet, problemReportsPrefix+"?stored=true", "")

	require.Equal(t, http.StatusOK, status, body)
	assert.Empty(t, rig.brrbinRequests(before), "the stored list asks brrbin nothing")
	var list problemreport.SentReportList
	require.NoError(t, json.Unmarshal([]byte(body), &list), body)
	require.Len(t, list.Reports, 1)
	assert.Equal(t, "received", list.Reports[0].Status)
}
