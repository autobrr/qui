// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prowlarr

import (
	"context"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	gojackett "github.com/autobrr/qui/pkg/gojackett"
	"github.com/autobrr/qui/pkg/redact"
)

type Config struct {
	Host       string
	APIKey     string
	BasicUser  string
	BasicPass  string
	Timeout    int
	HTTPClient *http.Client
	UserAgent  string
	Version    string
}

type TorznabError struct {
	Code    string `xml:"code,attr"`
	Message string `xml:",chardata"`
}

type responseError struct {
	StatusCode int
	RetryAfter string
}

func (e *responseError) Error() string {
	return fmt.Sprintf("prowlarr returned status %d", e.StatusCode)
}

func (e *responseError) HTTPStatusCode() int {
	return e.StatusCode
}

func (e *responseError) RetryAfterHeader() string {
	return e.RetryAfter
}

type Client struct {
	host       string
	apiKey     string
	basicUser  string
	basicPass  string
	httpClient *http.Client
	userAgent  string
	version    string
}

func NewClient(cfg Config) *Client {
	timeout := time.Duration(cfg.Timeout) * time.Second
	if timeout <= 0 {
		timeout = 30 * time.Second
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: timeout}
	}

	ua := strings.TrimSpace(cfg.UserAgent)
	if ua == "" {
		ua = "qui"
	}
	version := strings.TrimSpace(cfg.Version)
	if version != "" && !strings.Contains(ua, version) {
		ua = fmt.Sprintf("%s/%s", ua, version)
	}

	return &Client{
		host:       strings.TrimRight(cfg.Host, "/"),
		apiKey:     cfg.APIKey,
		basicUser:  strings.TrimSpace(cfg.BasicUser),
		basicPass:  strings.TrimSpace(cfg.BasicPass),
		httpClient: withoutAPIKeyOffHost(client),
		userAgent:  ua,
		version:    version,
	}
}

func withoutAPIKeyOffHost(client *http.Client) *http.Client {
	guarded := *client
	guarded.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if !strings.EqualFold(req.URL.Hostname(), via[0].URL.Hostname()) {
			req.Header.Del("X-Api-Key")
		}
		if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		return nil
	}
	return &guarded
}

type Indexer struct {
	ID                 int    `json:"id"`
	Name               string `json:"name"`
	Description        string `json:"description"`
	Implementation     string `json:"implementation"`
	ImplementationName string `json:"implementationName"`
	Enable             bool   `json:"enable"`
	Protocol           string `json:"protocol"`
}

type IndexerDetail struct {
	ID                 int            `json:"id"`
	Name               string         `json:"name"`
	Description        string         `json:"description"`
	Implementation     string         `json:"implementation"`
	ImplementationName string         `json:"implementationName"`
	Enable             bool           `json:"enable"`
	Fields             []IndexerField `json:"fields"`
}

type IndexerField struct {
	Order    int    `json:"order"`
	Name     string `json:"name"`
	Label    string `json:"label"`
	Value    any    `json:"value"`
	Type     string `json:"type"`
	Advanced bool   `json:"advanced"`
}

func (c *Client) SearchIndexer(ctx context.Context, indexerID string, params map[string]string) (gojackett.Rss, error) {
	var rss gojackett.Rss

	if strings.TrimSpace(indexerID) == "" {
		return rss, errors.New("prowlarr indexer ID is required")
	}
	if c.httpClient == nil {
		return rss, errors.New("prowlarr HTTP client is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	query := url.Values{}
	for key, value := range params {
		if strings.TrimSpace(value) == "" {
			continue
		}
		query.Set(key, value)
	}

	if query.Get("t") == "" {
		query.Set("t", "search")
	}
	if c.apiKey != "" {
		query.Set("apikey", c.apiKey)
	}

	endpoint, err := url.JoinPath(c.host, "api", "v1", "indexer", strings.TrimSpace(indexerID), "newznab")
	if err != nil {
		return rss, fmt.Errorf("failed to build prowlarr endpoint: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return rss, fmt.Errorf("failed to build prowlarr request: %w", err)
	}
	req.URL.RawQuery = query.Encode()
	if c.basicUser != "" {
		req.SetBasicAuth(c.basicUser, c.basicPass)
	}
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return rss, fmt.Errorf("prowlarr request failed: %w", redact.URLError(err))
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return rss, &responseError{
			StatusCode: resp.StatusCode,
			RetryAfter: resp.Header.Get("Retry-After"),
		}
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return rss, fmt.Errorf("failed to read prowlarr response: %w", err)
	}

	bodyStr := strings.TrimSpace(string(body))
	if strings.HasPrefix(bodyStr, "<error") {
		var torznabErr TorznabError
		if err := xml.Unmarshal(body, &torznabErr); err != nil {
			return rss, fmt.Errorf("failed to decode torznab error response: %w", err)
		}
		return rss, fmt.Errorf("torznab error %s: %s", torznabErr.Code, torznabErr.Message)
	}

	if err := xml.Unmarshal(body, &rss); err != nil {
		return rss, fmt.Errorf("failed to decode prowlarr response: %w", err)
	}

	return rss, nil
}

func (c *Client) GetIndexers(ctx context.Context) ([]Indexer, error) {
	if c.httpClient == nil {
		return nil, errors.New("prowlarr HTTP client is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	endpoint, err := url.JoinPath(c.host, "api", "v1", "indexer")
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr endpoint: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr request: %w", err)
	}
	if c.apiKey != "" {
		req.Header.Set("X-Api-Key", c.apiKey)
	}
	if c.basicUser != "" {
		req.SetBasicAuth(c.basicUser, c.basicPass)
	}
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to query prowlarr: %w", err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return nil, errors.New("prowlarr endpoint not found (404)")
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, fmt.Errorf("prowlarr returned %d (unauthorized)", resp.StatusCode)
	default:
		return nil, fmt.Errorf("prowlarr unexpected status %d", resp.StatusCode)
	}

	var payload []Indexer
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("failed to decode prowlarr response: %w", err)
	}

	return payload, nil
}

func (c *Client) GetIndexer(ctx context.Context, indexerID int) (*IndexerDetail, error) {
	if c.httpClient == nil {
		return nil, errors.New("prowlarr HTTP client is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	endpoint, err := url.JoinPath(c.host, "api", "v1", "indexer", strconv.Itoa(indexerID))
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr endpoint: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr request: %w", err)
	}
	if c.apiKey != "" {
		req.Header.Set("X-Api-Key", c.apiKey)
	}
	if c.basicUser != "" {
		req.SetBasicAuth(c.basicUser, c.basicPass)
	}
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to query prowlarr: %w", err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return nil, fmt.Errorf("prowlarr indexer %d not found (404)", indexerID)
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, fmt.Errorf("prowlarr returned %d (unauthorized)", resp.StatusCode)
	default:
		return nil, fmt.Errorf("prowlarr unexpected status %d", resp.StatusCode)
	}

	var payload IndexerDetail
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("failed to decode prowlarr response: %w", err)
	}

	return &payload, nil
}

func ExtractDomainFromIndexerFields(fields []IndexerField) string {
	for _, field := range fields {
		if field.Value == nil {
			continue
		}

		valueStr := fmt.Sprintf("%v", field.Value)
		if valueStr == "" {
			continue
		}

		fieldName := strings.ToLower(field.Name)
		if fieldName == "baseurl" || fieldName == "base_url" || fieldName == "url" || fieldName == "siteurl" || fieldName == "site_url" {
			if domain := extractDomainFromURL(valueStr); domain != "" {
				return domain
			}
		}

		if strings.HasPrefix(valueStr, "http://") || strings.HasPrefix(valueStr, "https://") {
			if domain := extractDomainFromURL(valueStr); domain != "" {
				return domain
			}
		}
	}

	return ""
}

func extractDomainFromURL(urlStr string) string {
	if urlStr == "" {
		return ""
	}

	u, err := url.Parse(urlStr)
	if err != nil {
		return ""
	}

	hostname := u.Hostname()
	if hostname == "" {
		return ""
	}

	parts := strings.Split(hostname, ".")
	if len(parts) >= 3 {
		if parts[0] == "www" || parts[0] == "api" || parts[0] == "tracker" {
			hostname = strings.Join(parts[1:], ".")
		}
	}

	return hostname
}

type IndexerStatus struct {
	IndexerID    int
	DisabledTill time.Time
}

type indexerStatusPayload struct {
	IndexerID    int        `json:"indexerId"`
	DisabledTill *time.Time `json:"disabledTill"`
}

func (c *Client) GetIndexerStatus(ctx context.Context) ([]IndexerStatus, error) {
	endpoint, err := url.JoinPath(c.host, "api", "v1", "indexerstatus")
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr endpoint: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to build prowlarr request: %w", err)
	}
	if c.apiKey != "" {
		req.Header.Set("X-Api-Key", c.apiKey)
	}
	if c.basicUser != "" {
		req.SetBasicAuth(c.basicUser, c.basicPass)
	}
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to query prowlarr: %w", redact.URLError(err))
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("prowlarr indexer status returned status %d", resp.StatusCode)
	}

	var payload []indexerStatusPayload
	if err := jsonv2.UnmarshalRead(resp.Body, &payload); err != nil {
		return nil, fmt.Errorf("failed to decode prowlarr indexer status: %w", err)
	}

	statuses := make([]IndexerStatus, 0, len(payload))
	for _, entry := range payload {
		if entry.DisabledTill == nil {
			continue
		}
		statuses = append(statuses, IndexerStatus{IndexerID: entry.IndexerID, DisabledTill: *entry.DisabledTill})
	}
	return statuses, nil
}
