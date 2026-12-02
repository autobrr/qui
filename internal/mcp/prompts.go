// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

type namedPrompt struct {
	prompt *sdk.Prompt
	text   string
	needs  []namedTool
}

func (p namedPrompt) visibleTo(key *models.APIKey) bool {
	for _, tool := range p.needs {
		if !tool.visibleTo(key) {
			return false
		}
	}
	return true
}

func (p namedPrompt) add(server *sdk.Server) {
	server.AddPrompt(p.prompt, func(context.Context, *sdk.GetPromptRequest) (*sdk.GetPromptResult, error) {
		return &sdk.GetPromptResult{
			Description: p.prompt.Description,
			Messages:    []*sdk.PromptMessage{{Role: "user", Content: &sdk.TextContent{Text: p.text}}},
		}, nil
	})
}

var namedPrompts = []namedPrompt{healthCheckPrompt}

var healthCheckPrompt = namedPrompt{
	prompt: &sdk.Prompt{
		Name:        "health_check",
		Title:       "Check the health of qui",
		Description: "Checks each instance for torrents in an error state, unregistered torrents and tracker problems, and reports what needs the user.",
	},
	needs: []namedTool{listInstancesTool, summarizeTorrentsTool, searchTorrentsTool, getTorrentTool},
	text: `Check the health of my qBittorrent instances in qui, and change nothing.

1. Call list_instances. Note each instance that qui does not reach.
2. For each instance that qui reaches, call summarize_torrents with no filter, and read the counts of the statuses errored, unregistered, tracker_down and tracker_error. When tracker_health is false, qui cannot check the trackers of that instance: report that, and do not count it as healthy.
3. For each of these statuses with a count above zero, call search_torrents with that status, the fields name, state, category and tracker, and a limit of 10, to name the torrents.
4. For a few of those torrents, call get_torrent with the part trackers, and read the message of each tracker that does not work.

Then report what needs my attention, by instance: the problem, how many torrents it affects, a few of their names, the tracker message, and what I can do about it in qui. Put the problems that lose data or block seeding first. When nothing needs me, say so in one sentence.`,
}
