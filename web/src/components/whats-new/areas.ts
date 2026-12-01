/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: common

const database = "whatsNew.areas.database"
const filesAndPaths = "whatsNew.areas.filesAndPaths"
const indexers = "whatsNew.areas.indexers"
const liveUpdates = "whatsNew.areas.liveUpdates"
const logs = "whatsNew.areas.logs"
const orphanScan = "whatsNew.areas.orphanScan"
const qbittorrent = "whatsNew.areas.qbittorrent"
const selfUpdate = "whatsNew.areas.selfUpdate"
const torrents = "whatsNew.areas.torrents"
const transfers = "whatsNew.areas.transfers"
const webUi = "whatsNew.areas.webUi"

export const changeAreaKeys: Record<string, string> = {
  api: "whatsNew.areas.api",
  "api-keys": "whatsNew.areas.api",
  arr: "whatsNew.areas.integrations",
  auth: "whatsNew.areas.authentication",
  automations: "whatsNew.areas.automations",
  backups: "whatsNew.areas.backups",
  clientmigrate: "whatsNew.areas.clientMigration",
  config: "whatsNew.areas.configuration",
  crossseed: "whatsNew.areas.crossSeed",
  "cross-seed": "whatsNew.areas.crossSeed",
  dashboard: "whatsNew.areas.dashboard",
  database,
  db: database,
  dirscan: "whatsNew.areas.dirScan",
  docker: "whatsNew.areas.docker",
  fs: filesAndPaths,
  fsops: filesAndPaths,
  gojackett: indexers,
  hardlink: filesAndPaths,
  hardlinktree: filesAndPaths,
  helpertorrent: transfers,
  indexers,
  i18n: webUi,
  instances: "whatsNew.areas.instances",
  jackett: indexers,
  license: "whatsNew.areas.license",
  logging: logs,
  logs,
  metrics: "whatsNew.areas.metrics",
  mobile: webUi,
  notices: "whatsNew.areas.systemNotices",
  orphan: orphanScan,
  "orphan-scan": orphanScan,
  orphanscan: orphanScan,
  pathcmp: filesAndPaths,
  paths: filesAndPaths,
  pathutil: filesAndPaths,
  peers: "whatsNew.areas.peers",
  preferences: "whatsNew.areas.preferences",
  "problem-reports": "whatsNew.areas.problemReports",
  proxy: "whatsNew.areas.clientProxy",
  pwa: webUi,
  qbit: qbittorrent,
  qbittorrent,
  redact: logs,
  reflink: filesAndPaths,
  reflinktree: filesAndPaths,
  release: selfUpdate,
  rss: "whatsNew.areas.rss",
  search: "whatsNew.areas.search",
  settings: webUi,
  shares: "whatsNew.areas.shares",
  sse: liveUpdates,
  sshpool: "whatsNew.areas.ssh",
  statistics: "whatsNew.areas.statistics",
  stream: liveUpdates,
  support: "whatsNew.areas.support",
  swagger: "whatsNew.areas.api",
  sync: liveUpdates,
  themes: "whatsNew.areas.themes",
  torrents,
  torznab: indexers,
  trackericons: "whatsNew.areas.trackerIcons",
  transfer: transfers,
  transfers,
  ui: webUi,
  update: selfUpdate,
  web: webUi,
  windows: "whatsNew.areas.windows",
}
