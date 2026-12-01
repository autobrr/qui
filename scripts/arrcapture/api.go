// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

const apiKey = "0123456789abcdef0123456789abcdef"

type api interface {
	do(method, path string, query url.Values, body []byte) (int, []byte, error)
}

type reply struct {
	file string
	body []byte
}

func get(a api, path string, query url.Values) ([]byte, error) {
	status, body, err := a.do(http.MethodGet, path, query, nil)
	if err != nil {
		return nil, err
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("GET %s?%s: status %d: %.500s", path, query.Encode(), status, body)
	}
	return body, nil
}

func getJSON(a api, path string, query url.Values, out any) error {
	body, err := get(a, path, query)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("GET %s: %w", path, err)
	}
	return nil
}

func postJSON(a api, path string, query url.Values, in, out any) error {
	data, err := json.Marshal(in)
	if err != nil {
		return err
	}
	status, body, err := a.do(http.MethodPost, path, query, data)
	if err != nil {
		return err
	}
	if status != http.StatusOK && status != http.StatusCreated {
		return fmt.Errorf("POST %s: status %d: %.500s", path, status, body)
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("POST %s: %w", path, err)
	}
	return nil
}

type command struct {
	Name   string `json:"name"`
	Status string `json:"status"`
}

func waitForCommands(a api, apiVersion string, wait time.Duration) error {
	return poll(wait, func() (bool, error) {
		var commands []command
		if err := getJSON(a, "/api/"+apiVersion+"/command", nil, &commands); err != nil {
			return false, err
		}
		for _, c := range commands {
			if c.Status == "queued" || c.Status == "started" {
				return false, nil
			}
		}
		return true, nil
	})
}

func poll(wait time.Duration, ready func() (bool, error)) error {
	deadline := time.Now().Add(wait)
	for {
		ok, err := ready()
		if ok || err != nil {
			return err
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("not ready after %s", wait)
		}
		time.Sleep(pollInterval)
	}
}
