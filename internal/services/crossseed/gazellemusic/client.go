// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/buildinfo"
	"github.com/autobrr/qui/pkg/httphelpers"
	"github.com/autobrr/qui/pkg/infohash"
)

var sharedTransport = func() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConns = 100
	t.MaxIdleConnsPerHost = 10
	t.IdleConnTimeout = 90 * time.Second
	t.ForceAttemptHTTP2 = true
	if testing.Testing() {
		blockLiveTrackerDials(t)
	}
	return t
}()

func blockLiveTrackerDials(t *http.Transport) {
	t.Proxy = nil
	dialer := &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second}
	dialer.Control = func(_, address string, _ syscall.RawConn) error {
		if host, _, err := net.SplitHostPort(address); err == nil {
			if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
				return nil
			}
		}
		panic("gazellemusic: test tried to dial a live tracker at " + address +
			" (give the client a Route to a fake site, or stub the lookup)")
	}
	t.DialContext = dialer.DialContext
}

var ErrAccessDenied = errors.New("rejected the API key or this IP")

var ErrNoAnswer = errors.New("the site did not answer in time")

var ErrInvalidFileList = errors.New("torrent details returned an invalid file list")

type ServerError struct {
	Status int
}

func (e *ServerError) Error() string {
	return fmt.Sprintf("the site returned server error %d", e.Status)
}

type TrackerSpec struct {
	Host        string
	SourceFlag  string
	LegacyFlags []string
}

func (s TrackerSpec) TargetHashes(torrentBytes []byte) ([]infohash.Hash, error) {
	flags := append([]string{s.SourceFlag}, s.LegacyFlags...)
	hashes, err := CalculateHashesWithSources(torrentBytes, flags)
	if err != nil {
		return nil, err
	}
	out := make([]infohash.Hash, 0, len(flags))
	for _, flag := range flags {
		hash, err := infohash.Parse(hashes[flag])
		if err != nil {
			return nil, err
		}
		out = append(out, hash)
	}
	return out, nil
}

type AjaxResponse struct {
	Status   string          `json:"status"`
	Response json.RawMessage `json:"response"`
	Error    string          `json:"error"`
}

type TorrentResponse struct {
	Group   TorrentGroup   `json:"group"`
	Torrent TorrentDetails `json:"torrent"`
}

type TorrentGroup struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type TorrentDetails struct {
	ID       int64  `json:"id"`
	InfoHash string `json:"infoHash"`
	Size     int64  `json:"size"`
	Format   string `json:"format"`
	FilePath string `json:"filePath"`
	FileList string `json:"fileList"`
}

type SearchResponse struct {
	Results []SearchResult `json:"results"`
}

type SearchResult struct {
	GroupID   FlexInt         `json:"groupId"`
	GroupName string          `json:"groupName"`
	Artist    string          `json:"artist"`
	Torrents  []SearchTorrent `json:"torrents"`
}

type SearchTorrent struct {
	TorrentID FlexInt `json:"torrentId"`
	Size      int64   `json:"size"`
	Format    string  `json:"format"`
	FileCount FlexInt `json:"fileCount"`
}

type FlexInt int64

func (f *FlexInt) UnmarshalJSON(data []byte) error {
	var n int64
	if err := json.Unmarshal(data, &n); err == nil {
		*f = FlexInt(n)
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		parsed, err := parseInt64(s)
		if err != nil {
			return err
		}
		*f = FlexInt(parsed)
		return nil
	}
	return fmt.Errorf("cannot unmarshal %s into FlexInt", string(data))
}

type TorrentSearchResult struct {
	TorrentID int64
	GroupID   int64
	Size      int64
	Format    string
	FileCount int
	Title     string
	InfoHash  infohash.Hash
}

type TorrentDetailResult struct {
	TorrentID int64
	GroupID   int64
	Size      int64
	Format    string
	Title     string
	Files     []FileEntry
}

type Client struct {
	baseURL    string
	apiKey     string
	httpClient *http.Client
	slots      *RequestSlots
	host       string
	spec       TrackerSpec
}

type Route struct {
	BaseURL   string
	Transport http.RoundTripper
}

func SiteRoute(site Site) Route {
	return Route{BaseURL: "https://" + site.Host, Transport: sharedTransport}
}

func NewClient(site Site, apiKey string, slots *RequestSlots, route Route) *Client {
	return &Client{
		baseURL:    route.BaseURL,
		apiKey:     apiKey,
		httpClient: httphelpers.NewClient(30*time.Second, route.Transport),
		slots:      slots,
		host:       site.Host,
		spec:       site.TrackerSpec,
	}
}

func (c *Client) Host() string       { return c.host }
func (c *Client) SourceFlag() string { return c.spec.SourceFlag }

func (c *Client) browseFollowUpReserve() time.Duration {
	return c.slots.browseFollowUpReserve(c.host)
}

func (c *Client) TargetHashes(torrentBytes []byte) ([]infohash.Hash, error) {
	return c.spec.TargetHashes(torrentBytes)
}

func (c *Client) request(ctx context.Context, cooldownWait time.Duration, action apiAction, params url.Values) ([]byte, error) {
	if err := c.slots.take(ctx, c.host, action, cooldownWait); err != nil {
		return nil, err
	}
	body, err := c.send(ctx, action, params)
	refused, ok := errors.AsType[*RateLimitedError](err)
	if !ok || cooldownWait <= 0 {
		return body, err
	}
	if err := c.slots.take(ctx, c.host, action, cooldownWait); err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, &RateLimitedError{Site: refused.Site, Until: c.slots.CooldownEnd([]string{c.host})}
		}
		return nil, err
	}
	return c.send(ctx, action, params)
}

func (c *Client) send(ctx context.Context, action apiAction, params url.Values) ([]byte, error) {
	const endpoint = "ajax.php"
	reqURL, err := url.Parse(c.baseURL)
	if err != nil {
		return nil, fmt.Errorf("parse base URL for %s: %w", endpoint, err)
	}
	reqURL = reqURL.JoinPath(endpoint)
	query := params.Clone()
	if query == nil {
		query = url.Values{}
	}
	query.Set("action", string(action))
	reqURL.RawQuery = query.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("create request for %s: %w", endpoint, err)
	}
	req.Header.Set("Authorization", c.apiKey)
	req.Header.Set("User-Agent", buildinfo.UserAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request to %s: %w", endpoint, noAnswer(err))
	}
	defer resp.Body.Close()

	body, readErr := io.ReadAll(resp.Body)
	if refusal, refused := parseRefusal(resp, body, time.Now()); refused {
		refusal.info.addCounters(log.Warn().Str("site", c.host).Str("action", string(action)).Stringer("cooldown", refusal.cooldown)).
			Msg("gazelle: the site refused a request for its rate limit")
		return body, c.slots.refuse(c.host, refusal.cooldown)
	}
	if resp.StatusCode >= http.StatusInternalServerError {
		return body, &ServerError{Status: resp.StatusCode}
	}
	if readErr != nil {
		return nil, fmt.Errorf("read response from %s: %w", endpoint, noAnswer(readErr))
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		text := strings.TrimSpace(string(body))
		var ajaxErr AjaxResponse
		if json.Unmarshal(body, &ajaxErr) == nil && ajaxErr.Error != "" {
			text = ajaxErr.Error
		}
		if len(text) > 200 {
			text = text[:200]
		}
		text = strings.ToValidUTF8(text, "")
		return body, fmt.Errorf("%w: status %d: %s", ErrAccessDenied, resp.StatusCode, text)
	}
	if resp.StatusCode != http.StatusOK {
		return body, fmt.Errorf("API request failed with status %d: %s", resp.StatusCode, string(body))
	}
	return body, nil
}

func noAnswer(err error) error {
	if timeout, ok := errors.AsType[net.Error](err); ok && timeout.Timeout() {
		return fmt.Errorf("%w: %w", ErrNoAnswer, err)
	}
	return err
}

func (c *Client) ajax(ctx context.Context, cooldownWait time.Duration, action apiAction, params url.Values) (*AjaxResponse, error) {
	body, err := c.request(ctx, cooldownWait, action, params)
	if err != nil {
		return nil, err
	}
	var resp AjaxResponse
	if err := json.Unmarshal(body, &resp); err != nil {
		return nil, fmt.Errorf("failed to parse response: %w", err)
	}
	if resp.Status != "success" {
		if isAccessDeniedText(resp.Error) {
			return nil, fmt.Errorf("%w: %s", ErrAccessDenied, resp.Error)
		}
		return nil, fmt.Errorf("API error: %s", resp.Error)
	}
	return &resp, nil
}

func (c *Client) CheckKey(ctx context.Context) error {
	_, err := c.ajax(ctx, 0, actionIndex, nil)
	return err
}

func isAccessDeniedText(text string) bool {
	return strings.EqualFold(text, "Your IP address has been banned.") || strings.EqualFold(text, "invalid token")
}

func isMissingTorrentError(err error, includeHash bool) bool {
	lower := strings.ToLower(err.Error())
	if strings.Contains(lower, "bad id parameter") || strings.Contains(lower, "bad parameters") {
		return true
	}
	return includeHash && strings.Contains(lower, "bad hash parameter")
}

func (c *Client) SearchByHash(ctx context.Context, hash infohash.Hash) (*TorrentSearchResult, error) {
	params := url.Values{}
	params.Set("hash", hash.Upper())

	resp, err := c.ajax(ctx, waitWithinDeadline, actionTorrent, params)
	if errors.Is(err, ErrAccessDenied) || IsRateLimited(err) {
		return nil, err
	}
	if err != nil {
		if isMissingTorrentError(err, true) {
			log.Debug().Stringer("hash", hash).Str("site", c.host).Msg("gazelle: no match by hash")
			return nil, nil
		}
		return nil, err
	}

	var torrentResp TorrentResponse
	if err := json.Unmarshal(resp.Response, &torrentResp); err != nil {
		return nil, err
	}

	var infoHash infohash.Hash
	if torrentResp.Torrent.InfoHash != "" {
		if infoHash, err = infohash.Parse(torrentResp.Torrent.InfoHash); err != nil {
			return nil, ErrInconsistentIdentity
		}
	}

	return &TorrentSearchResult{
		TorrentID: torrentResp.Torrent.ID,
		GroupID:   torrentResp.Group.ID,
		Size:      torrentResp.Torrent.Size,
		Title:     torrentResp.Group.Name,
		InfoHash:  infoHash,
	}, nil
}

func (c *Client) SearchByFilename(ctx context.Context, filename string) ([]TorrentSearchResult, error) {
	params := url.Values{}
	params.Set("filelist", filename)

	resp, err := c.ajax(ctx, waitWithinDeadline, actionBrowse, params)
	if err != nil {
		return nil, err
	}

	var searchResp SearchResponse
	if err := json.Unmarshal(resp.Response, &searchResp); err != nil {
		return nil, err
	}

	results := make([]TorrentSearchResult, 0, 64)
	for _, r := range searchResp.Results {
		for _, t := range r.Torrents {
			results = append(results, TorrentSearchResult{
				TorrentID: int64(t.TorrentID),
				GroupID:   int64(r.GroupID),
				Size:      t.Size,
				Format:    t.Format,
				FileCount: int(t.FileCount),
				Title:     r.GroupName,
			})
		}
	}
	return results, nil
}

func (c *Client) GetTorrentDetails(ctx context.Context, torrentID int64) (*TorrentDetailResult, error) {
	params := url.Values{}
	params.Set("id", strconv.FormatInt(torrentID, 10))

	resp, err := c.ajax(ctx, waitWithinDeadline, actionTorrent, params)
	if errors.Is(err, ErrAccessDenied) || IsRateLimited(err) {
		return nil, err
	}
	if err != nil {
		if isMissingTorrentError(err, false) {
			log.Trace().Int64("torrentID", torrentID).Str("site", c.host).Msg("gazelle: torrent details missing id")
			return nil, nil
		}
		return nil, err
	}

	var torrentResp TorrentResponse
	if err := json.Unmarshal(resp.Response, &torrentResp); err != nil {
		return nil, err
	}

	files, err := ParseFileList(torrentResp.Torrent.FilePath, torrentResp.Torrent.FileList, torrentResp.Torrent.Size)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrInvalidFileList, err)
	}

	return &TorrentDetailResult{
		TorrentID: torrentResp.Torrent.ID,
		GroupID:   torrentResp.Group.ID,
		Size:      torrentResp.Torrent.Size,
		Format:    torrentResp.Torrent.Format,
		Title:     torrentResp.Group.Name,
		Files:     files,
	}, nil
}

func (c *Client) DownloadTorrent(ctx context.Context, torrentID int64, cooldownWait time.Duration) ([]byte, error) {
	params := url.Values{}
	params.Set("id", strconv.FormatInt(torrentID, 10))

	body, err := c.request(ctx, cooldownWait, actionDownload, params)
	if err != nil {
		return nil, err
	}

	if !looksLikeTorrentPayload(body) {
		var ajaxErr AjaxResponse
		if json.Unmarshal(body, &ajaxErr) == nil && ajaxErr.Error != "" {
			if isAccessDeniedText(ajaxErr.Error) {
				return nil, fmt.Errorf("%w: %s", ErrAccessDenied, ajaxErr.Error)
			}
			return nil, fmt.Errorf("download failed: %s", ajaxErr.Error)
		}
		return nil, fmt.Errorf("downloaded data appears invalid (size=%d)", len(body))
	}
	return body, nil
}

func looksLikeTorrentPayload(body []byte) bool {
	if len(body) == 0 || body[0] != 'd' {
		return false
	}

	decoded, err := decodeBencode(body)
	if err != nil {
		return false
	}

	m, ok := decoded.(map[string]any)
	if !ok {
		return false
	}

	info, ok := m["info"]
	if !ok {
		return false
	}

	_, ok = info.(map[string]any)
	return ok
}
