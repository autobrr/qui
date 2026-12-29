---
status: accepted
date: 2026-12-29
---

# Explicit hash copy targets preserve the existing field API

The torrent field API’s `hash` choice prefers the v1 Infohash. Existing integrations can rely on that choice even when qBittorrent uses a different Torrent hash. The three copy actions request `infohash_v1`, `infohash_v2` or `qbittorrent_id` explicitly. Each returns only the named identifier. A legacy client’s sole 40-character hash also supplies v1 when both versioned fields are absent. The generic `hash` choice keeps its historical behavior.
