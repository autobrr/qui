// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"github.com/autobrr/qui/internal/mcp"
)

const (
	reasonBrowserOnly       = "only a signed-in browser may do this, do this in qui"
	reasonNoDescription     = "this route has no API description yet, do this in qui"
	reasonCredential        = "this sets or tests an address that qui or qBittorrent calls with a stored credential, do this in qui"
	reasonCredentialRemoval = "this removes a stored credential of qui, do this in qui"
	reasonSendsHash         = "this sets an address that qBittorrent sends the info hash of a torrent to, do this in qui"
	reasonProgram           = "this runs a program on the server, do this in qui"
	reasonApplyRule         = "a rule that runs now can run a program on the server, do this in qui"
	reasonSetsProgram       = "this can choose an External program that qui runs, do this in qui"
	reasonSharesFile        = "this makes a torrent of any file on the server and can seed it, do this in qui"
	reasonRestore           = "this restores a backup over an instance, do this in qui"
	reasonFile              = "this answers with a file, do this in qui"
	reasonImage             = "this answers with images, do this in qui"
	reasonStream            = "this answers with a stream that never ends, do this in qui"
	reasonSearchStream      = "this answers with a stream of lines, POST /torznab/search gives the same results in one answer, do this in qui"
	reasonTorrentFile       = "this needs a `.torrent` file, do this in qui"
	reasonManifest          = "this needs a backup manifest file, do this in qui"
	reasonSignIn            = "this signs in to qui, do this in qui"
	reasonMCPEndpoint       = "this is the MCP endpoint itself, do this in qui"
	reasonMCPSettings       = "the MCP settings are changed in qui, do this in qui"
	reasonReorderRules      = "the MCP workflow tools do not reorder rules, do this in qui"
	reasonCheckGlobalRule   = "the MCP workflow tools do not check a drafted Global rule, do this in qui"
	reasonMoveRule          = "this turns an instance rule into a Global rule, do this in qui"
)

var plannedNamedTools = []string{
	"list_instances", "search_torrents", "summarize_torrents", "get_torrent", "read_logs",
	"get_automation_reference", "list_automations", "list_automation_activity", "preview_automation",
	"dry_run_automation", "save_automation", "change_torrents", "add_torrent", "set_speed_limits", "delete_torrents",
}

type reachLine struct {
	route  string
	reach  mcp.Reach
	tools  []string
	reason string
}

func named(route string, tools ...string) reachLine {
	return reachLine{route: route, reach: mcp.ReachNamedTool, tools: tools}
}

func general(route string) reachLine {
	return reachLine{route: route, reach: mcp.ReachGeneral}
}

func destructive(route string) reachLine {
	return reachLine{route: route, reach: mcp.ReachDestructive}
}

func offLimits(route, reason string) reachLine {
	return reachLine{route: route, reach: mcp.ReachOffLimits, reason: reason}
}

var reachLines = []reachLine{
	named("GET /instances", "list_instances"),
	named("GET /instances/{instanceID}/torrents", "search_torrents", "summarize_torrents", "change_torrents", "delete_torrents"),
	named("GET /instances/{instanceID}/torrents/{hash}/properties", "get_torrent"),
	named("GET /instances/{instanceID}/torrents/{hash}/trackers", "get_torrent"),
	named("GET /instances/{instanceID}/torrents/{hash}/files", "get_torrent"),
	named("GET /logs/files", "read_logs"),
	named("GET /logs/files/{filename}", "read_logs"),
	named("POST /instances/{instanceID}/torrents/bulk-action", "change_torrents", "delete_torrents"),
	named("POST /instances/{instanceID}/torrents", "add_torrent"),
	named("PATCH /instances/{instanceID}/preferences", "set_speed_limits"),
	named("POST /instances/{instanceID}/alternative-speed-limits/toggle", "set_speed_limits"),
	named("GET /instances/{instanceID}/automations", "list_automations", "save_automation"),
	named("POST /instances/{instanceID}/automations", "save_automation"),
	named("PUT /instances/{instanceID}/automations/{ruleID}", "save_automation"),
	named("POST /instances/{instanceID}/automations/preview", "preview_automation"),
	named("POST /instances/{instanceID}/automations/dry-run", "dry_run_automation"),
	named("GET /instances/{instanceID}/automations/activity", "list_automation_activity"),
	named("GET /automations/global", "list_automations", "save_automation"),
	named("POST /automations/global", "save_automation"),
	named("PUT /automations/global/{ruleID}", "save_automation"),
	named("POST /automations/global/preview", "preview_automation"),
	named("POST /automations/global/dry-run", "dry_run_automation"),

	destructive("DELETE /cross-seed/blocklist/{instanceID}/{infohash}"),
	destructive("DELETE /cross-seed/routes/{instanceID}"),
	destructive("DELETE /dir-scan/directories/{directoryID}"),
	destructive("POST /dir-scan/directories/{directoryID}/reset-files"),
	destructive("DELETE /filter-views/{id}"),
	destructive("DELETE /instances/{instanceID}"),
	destructive("DELETE /instances/{instanceID}/categories"),
	destructive("DELETE /instances/{instanceID}/tags"),
	destructive("DELETE /instances/{instanceID}/torrents/{hash}/trackers"),
	destructive("DELETE /instances/{instanceID}/rss/items"),
	destructive("DELETE /instances/{instanceID}/rss/rules/{ruleName}"),
	destructive("DELETE /instances/{instanceID}/torrent-creator/{taskID}"),
	destructive("DELETE /themes/custom/{id}"),
	destructive("DELETE /themes/settings"),
	destructive("DELETE /transfer-history"),
	destructive("POST /instances/{instanceID}/orphan-scan/runs/{runID}/confirm"),
	destructive("DELETE /automations/global/{ruleID}"),
	destructive("PUT /log-settings"),
	destructive("PUT /transfer-history/settings"),
	destructive("PUT /instances/{instanceID}/orphan-scan/settings"),

	offLimits("POST /instances", reasonCredential),
	offLimits("PUT /instances/{instanceID}", reasonCredential),
	offLimits("POST /instances/{instanceID}/test", reasonCredential),
	offLimits("PUT /instances/{instanceID}/torrents/{hash}/trackers", reasonCredential),
	offLimits("POST /arr/instances", reasonCredential),
	offLimits("PUT /arr/instances/{id}", reasonCredential),
	offLimits("DELETE /arr/instances/{id}", reasonCredentialRemoval),
	offLimits("POST /arr/instances/{id}/test", reasonCredential),
	offLimits("POST /arr/test", reasonCredential),
	offLimits("POST /notifications/targets", reasonCredential),
	offLimits("PUT /notifications/targets/{id}", reasonCredential),
	offLimits("DELETE /notifications/targets/{id}", reasonCredentialRemoval),
	offLimits("POST /notifications/targets/{id}/test", reasonCredential),
	offLimits("POST /torznab/indexers", reasonCredential),
	offLimits("PUT /torznab/indexers/{indexerID}", reasonCredential),
	offLimits("DELETE /torznab/indexers/{indexerID}", reasonCredentialRemoval),
	offLimits("POST /torznab/indexers/discover", reasonCredential),
	offLimits("POST /torznab/indexers/{indexerID}/test", reasonCredential),
	offLimits("POST /torznab/indexers/{indexerID}/caps/sync", reasonCredential),
	offLimits("POST /external-programs/execute", reasonProgram),
	offLimits("POST /instances/{instanceID}/torrent-creator", reasonSharesFile),
	offLimits("POST /instances/{instanceID}/automations/{ruleID}/apply", reasonApplyRule),
	offLimits("POST /automations/global/{ruleID}/apply", reasonApplyRule),
	offLimits("PUT /automations/global/order", reasonReorderRules),
	offLimits("POST /automations/global/check", reasonCheckGlobalRule),
	offLimits("POST /automations/global/move", reasonMoveRule),
	offLimits("PUT /cross-seed/settings", reasonSetsProgram),
	offLimits("PATCH /cross-seed/settings", reasonSetsProgram),
	offLimits("POST /instances/{instanceID}/backups/runs/{runID}/restore", reasonRestore),
	offLimits("POST /instances/{instanceID}/backups/import", reasonManifest),
	offLimits("POST /cross-seed/apply", reasonTorrentFile),
	offLimits("POST /cross-seed/season-pack/apply", reasonTorrentFile),
	offLimits("POST /cross-seed/manual/apply", reasonTorrentFile),
	offLimits("POST /cross-seed/manual/assemble", reasonTorrentFile),
	offLimits("POST /cross-seed/manual/assemble/check", reasonTorrentFile),
	offLimits("POST /cross-seed/manual/proposals", reasonTorrentFile),
	offLimits("GET /instances/{instanceID}/torrents/{hash}/export", reasonFile),
	offLimits("GET /instances/{instanceID}/torrents/{hash}/files/{fileIndex}/download", reasonFile),
	offLimits("GET /instances/{instanceID}/torrent-creator/{taskID}/file", reasonFile),
	offLimits("GET /instances/{instanceID}/backups/runs/{runID}/download", reasonFile),
	offLimits("GET /instances/{instanceID}/backups/runs/{runID}/items/{torrentHash}/download", reasonFile),
	offLimits("POST /torrents/export", reasonFile),
	offLimits("GET /tracker-icons", reasonImage),
	offLimits("GET /peer-client-icons/{name}", reasonImage),
	offLimits("GET /stream", reasonStream),
	offLimits("POST /stream/subscriptions", reasonStream),
	offLimits("GET /logs/stream", reasonStream),
	offLimits("GET /instances/{instanceID}/rss/events", reasonStream),
	offLimits("POST /torznab/search/stream", reasonSearchStream),
	offLimits("GET /auth/check-setup", reasonSignIn),
	offLimits("GET /auth/me", reasonSignIn),
	offLimits("GET /auth/pair", reasonSignIn),
	offLimits("GET /auth/validate", reasonSignIn),
	offLimits("POST /auth/login", reasonSignIn),
	offLimits("POST /auth/pair/exchange", reasonSignIn),
	offLimits("POST /auth/setup", reasonSignIn),
	offLimits("POST /mcp", reasonMCPEndpoint),
	offLimits("GET /mcp-settings", reasonMCPSettings),
	offLimits("PUT /mcp-settings", reasonMCPSettings),

	general("GET /themes"),
	general("GET /themes/custom"),
	general("GET /themes/settings"),
	general("GET /version"),
	general("GET /version/latest"),
	general("GET /version/whats-new"),
	general("DELETE /database/shrink/result"),
	general("DELETE /dir-scan/directories/{directoryID}/scan"),
	general("DELETE /instances/{instanceID}/orphan-scan/runs/{runID}"),
	general("DELETE /system-notices/{kind}"),
	general("DELETE /version/whats-new/prompt"),
	general("PATCH /cross-seed/search/settings"),
	general("PATCH /dir-scan/directories/{directoryID}"),
	general("PATCH /dir-scan/settings"),
	general("POST /cross-seed/blocklist"),
	general("POST /cross-seed/routes/{instanceID}/test"),
	general("POST /cross-seed/run"),
	general("POST /cross-seed/run/cancel"),
	general("POST /cross-seed/search/run"),
	general("POST /cross-seed/search/run/cancel"),
	general("POST /cross-seed/search/schedule/run"),
	general("POST /cross-seed/season-pack/check"),
	general("POST /cross-seed/torrents/{instanceID}/{hash}/apply"),
	general("POST /cross-seed/webhook/check"),
	general("POST /dir-scan/directories"),
	general("POST /dir-scan/directories/{directoryID}/requeue-no-match"),
	general("POST /dir-scan/directories/{directoryID}/scan"),
	general("POST /dir-scan/webhook/scan"),
	general("POST /filter-views"),
	general("POST /instances/{instanceID}/categories"),
	general("POST /instances/{instanceID}/disc-scans/{runID}/cancel"),
	general("POST /instances/{instanceID}/orphan-scan/scan"),
	general("POST /instances/{instanceID}/preferences/test-email"),
	general("POST /instances/{instanceID}/rss/articles/read"),
	general("POST /instances/{instanceID}/rss/feeds"),
	general("POST /instances/{instanceID}/rss/folders"),
	general("POST /instances/{instanceID}/rss/items/move"),
	general("POST /instances/{instanceID}/rss/items/refresh"),
	general("POST /instances/{instanceID}/rss/rules"),
	general("POST /instances/{instanceID}/rss/rule-preview"),
	general("POST /instances/{instanceID}/rss/rules/reprocess"),
	general("POST /instances/{instanceID}/tags"),
	offLimits("POST /instances/{instanceID}/torrents/add-peers", reasonSendsHash),
	general("POST /instances/{instanceID}/torrents/ban-peers"),
	general("POST /instances/{instanceID}/torrents/{hash}/disc-scans"),
	offLimits("POST /instances/{instanceID}/torrents/{hash}/trackers", reasonSendsHash),
	general("POST /themes/custom"),
	general("PUT /client-settings"),
	general("PUT /cross-seed/completion/{instanceID}"),
	general("PUT /cross-seed/routes/{instanceID}"),
	general("PUT /filter-views/{id}"),
	general("PUT /instances/order"),
	general("PUT /instances/{instanceID}/categories"),
	general("PUT /instances/{instanceID}/rss/feeds/url"),
	general("PUT /instances/{instanceID}/rss/rules/{ruleName}/rename"),
	general("PUT /instances/{instanceID}/status"),
	general("PUT /instances/{instanceID}/torrents/{hash}/files"),
	general("PUT /instances/{instanceID}/torrents/{hash}/rename"),
	general("PUT /instances/{instanceID}/torrents/{hash}/rename-file"),
	general("PUT /instances/{instanceID}/torrents/{hash}/rename-folder"),
	general("PUT /log-exclusions"),
	general("PUT /themes/custom/{id}"),
	general("PUT /themes/settings"),
	general("PUT /update-channel"),
}
