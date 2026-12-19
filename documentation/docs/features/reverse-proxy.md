---
sidebar_position: 7
title: qBittorrent reverse proxy for Sonarr, Radarr, and autobrr
sidebar_label: Reverse Proxy
description: Let external apps access qBittorrent through qui without credentials.
---

# Reverse proxy for external applications

qui includes a built-in reverse proxy. External applications such as autobrr, Sonarr, and Radarr connect to your qBittorrent instances through it without qBittorrent credentials.

## How it works

qui keeps a shared session with each qBittorrent instance and proxies requests from your external applications. The applications reuse the live session instead of logging in again.

## Setup instructions

### 1. Create a client API key

1. Open qui in your browser.
2. Go to **Settings → Client proxy**.
3. Click **Create key**.
4. Enter a name for the client (for example, "Sonarr").
5. Select the qBittorrent instance that you want to proxy.
6. Click **Create key**.
7. Copy the generated proxy URL now. qui shows it only once.

The **Client proxy** page lists every key with its client name, instance, host, and last-used date.

### 2. Configure your external application

Use qui as the qBittorrent host with the proxy URL format:

**Complete URL example:**
```text
http://localhost:7476/proxy/abc123def456ghi789jkl012mno345pqr678stu901vwx234yz
```

## Application-specific setup

### Sonarr / Radarr

1. Go to `Settings → Download Clients`.
2. Select `Show Advanced`.
3. Add a new **qBittorrent** client.
4. Set the host and port of qui.
5. Set URL Base to the `/proxy/...` path. If you use a custom base URL, include it (for example, `/qui/`).
6. Click **Test**. If the test succeeds, click **Save**.

### autobrr

1. Open `Settings → Download Clients`.
2. Add **qBittorrent** (or edit an existing client).
3. Enter the full URL, for example: `http://localhost:7476/proxy/abc123def456ghi789jkl012mno345pqr678stu901vwx234yz`
4. Leave username and password blank and click **Test**.
5. Leave basic auth blank. qui handles authentication.

If you use cross-seed integration with autobrr, see the [Cross-Seed](./cross-seed/autobrr.md) section. Adding autobrr's download client through the proxy also helps cross-seed catch releases announced on another tracker seconds later; see [Connect autobrr through the reverse proxy](./cross-seed/autobrr.md#connect-autobrr-through-the-reverse-proxy).

### cross-seed

1. Open the cross-seed configuration file.
2. Add or edit the `torrentClients` section.
3. Append the full URL as the documentation describes:
   ```js
   torrentClients: ["qbittorrent:http://localhost:7476/proxy/abc123def456ghi789jkl012mno345pqr678stu901vwx234yz"],
   ```
4. Save the configuration file and restart cross-seed.

### Upload Assistant

1. Open the Upload Assistant configuration file.
2. Add or edit `qui_proxy_url` under the qBitTorrent client settings.
3. Append the full URL, for example: `"qui_proxy_url": "http://localhost:7476/proxy/abc123def456ghi789jkl012mno345pqr678stu901vwx234yz",`
4. Leave all other authentication settings unchanged.
5. Save the configuration file.

## Supported applications

The reverse proxy works with any application that supports qBittorrent's Web API.

## Behind nginx or another proxy with basic auth

If a reverse proxy in front of qui asks for basic auth, turn off basic auth for the `/proxy/` path. The proxy otherwise rejects requests from external applications before they reach qui.

If you use nginx, add this location block. The example uses the base URL `/qui/` and the upstream name that swizzin creates. On swizzin, put the block in `/etc/nginx/apps/qui-proxy.conf` and replace `USERNAME` with your swizzin user.

```nginx
location /qui/proxy/ {
    proxy_pass              http://USERNAME.qui;
    proxy_set_header        Host $host;
    proxy_set_header        X-Forwarded-For $proxy_add_x_forwarded_for;
    auth_basic off;
}
```

On the server that runs nginx, run `nginx -t && systemctl reload nginx`.

## Security features

- **API key authentication**: each client needs its own key.
- **Instance isolation**: a key grants access to one qBittorrent instance.
- **Usage tracking**: qui records when clients last access each key.
- **Revocation**: delete a key to remove access.
- **No credential exposure**: qBittorrent passwords never leave qui.

## Intercepted endpoints

The proxy intercepts some qBittorrent API endpoints to improve performance and add qui-specific behavior. qui forwards most requests unchanged to qBittorrent.

### Read operations (served from qui)

qui serves these endpoints from its sync manager for faster responses:

| Endpoint | Description |
|----------|-------------|
| `/api/v2/torrents/info` | Torrent list with the filters of qui. See [How qui filters torrents/info](#how-qui-filters-torrentsinfo) |
| `/api/v2/torrents/search` | Torrent list with fuzzy search (qui-specific) |
| `/api/v2/torrents/categories` | Category list from synchronized data |
| `/api/v2/torrents/tags` | Tag list from synchronized data |
| `/api/v2/torrents/properties` | Torrent properties |
| `/api/v2/torrents/trackers` | Torrent trackers, with icon discovery |
| `/api/v2/torrents/files` | Torrent file list |
| `/api/v2/torrents/mediainfo` | MediaInfo report for a file on disk (qui-specific, needs **Local file access**) |

#### How qui filters torrents/info

qui decides the rows of `torrents/info` with the same rule as the torrent list and the sidebar counts. The result is the same on each qBittorrent version. It differs from a direct connection to qBittorrent in these cases:

- A `filter` value that qui does not know gives no rows. qBittorrent returns every torrent.
- Each filter name works on each version. For example, `running` and `resumed` mean the same thing on qBittorrent 4.x and 5.x.
- `uploading` means the same as `seeding`.
- A qBittorrent state name, such as `stalledUP`, matches that state in any letter case. `stalled_seeding` and the tracker health names `unregistered`, `tracker_down`, and `tracker_error` also narrow the list.
- `filter=unregistered` and `filter=tracker_down` remove those torrents from the list.
- Stopped torrents are not in `downloading`.
- `active` and `inactive` use one list of states on each version. qBittorrent 5.2 and later use the transfer rate.
- `tag=` works on qBittorrent 4.3.9, which has no tag parameter.
- qui splits a `category` value at each comma. qBittorrent reads the whole value as one category name.
- Below qBittorrent 4.6, the API cannot report the subcategories setting. qui then matches a category exactly.

`category=` gives the torrents with no category, and `tag=` gives the torrents with no tag, as in qBittorrent.

These endpoints proxy to qBittorrent and update qui's local state:

| Endpoint | Description |
|----------|-------------|
| `/api/v2/sync/maindata` | Full sync data (updates qui's cache) |
| `/api/v2/sync/torrentPeers` | Peer data (updates qui's peer state) |

### Write operations

| Endpoint | Behavior |
|----------|----------|
| `/api/v2/auth/login` | If the instance is healthy, returns success as a no-op |
| `/api/v2/torrents/reannounce` | If tracker monitoring is enabled, routes to qui's reannounce service |
| `/api/v2/torrents/setLocation` | Forwards to qBittorrent, invalidates the file cache, removes leftover folders |
| `/api/v2/torrents/renameFile` | Forwards to qBittorrent, invalidates the file cache |
| `/api/v2/torrents/renameFolder` | Forwards to qBittorrent, invalidates the file cache |
| `/api/v2/torrents/delete` | Forwards to qBittorrent, invalidates the file cache, updates the tracker health counts, removes leftover folders when files are deleted |
| `/api/v2/torrents/setCategory` | Forwards to qBittorrent unchanged, removes leftover folders |
| `/api/v2/torrents/setAutoManagement` | Forwards to qBittorrent unchanged, removes leftover folders when it turns ATM on |
| `/api/v2/torrents/editCategory` | Forwards to qBittorrent unchanged, removes leftover folders |
| `/api/v2/torrents/setSavePath` | Forwards to qBittorrent unchanged, removes leftover folders |
| `/api/v2/torrents/setDownloadPath` | Forwards to qBittorrent unchanged, removes leftover folders |
| `/api/v2/torrents/rename` | Forwards to qBittorrent unchanged |
| `/api/v2/torrents/filePrio` | Forwards to qBittorrent, invalidates the file cache |
| `/api/v2/torrents/removeCategories` | Forwards to qBittorrent unchanged |
| `/api/v2/torrents/stop`, `/api/v2/torrents/pause` | Forwards to qBittorrent unchanged, starts the [Unregistered since](./automations.md#unregistered-wait) of the stopped torrents over |
| `/api/v2/app/setPreferences` | Forwards to qBittorrent, invalidates the cached preferences |
| `/api/v2/torrents/addTrackers` | Forwards to qBittorrent, updates the tracker health counts, starts the [Unregistered wait](./automations.md#unregistered-wait) over |
| `/api/v2/torrents/editTracker` | Forwards to qBittorrent, updates the tracker health counts, starts the [Unregistered wait](./automations.md#unregistered-wait) over |
| `/api/v2/torrents/removeTrackers` | Forwards to qBittorrent, updates the tracker health counts, starts the [Unregistered wait](./automations.md#unregistered-wait) over |

qui answers a write in this table once it has updated the cached file lists, tracker health counts, and preferences that the write changes, so a read that the client sends next shows those. `torrents/info` comes from the torrent list that qui syncs from qBittorrent, and a write does not sync it: a new name, category, or save path shows there after the next sync.

qui accepts `/api/v2/torrents/add`, `/api/v2/app/setPreferences`, and each other write in this table below `/api/v2/torrents/` only as a POST request, as qBittorrent 4.5 and later do. A request with another method gets `405 Method Not Allowed`, and qui sends nothing to qBittorrent. A stop or pause with another method, or with a body that qui cannot read, goes to qBittorrent unchanged, and qui updates nothing. The same holds for the three tracker writes.

qui removes leftover folders only after qBittorrent answers with success, and only on an instance with **Local file access** or on a [remote instance](./ssh-access.md). A request sent as a URL-encoded form and one sent as a multipart form both count. See [Deleting and moving torrents](./torrent-management.md#deleting-and-moving-torrents).

#### Torrents that a Transfer or a Share holds

While a [Transfer](./transfers.md) or a [Share](./shares.md) holds a torrent, qui refuses each write in the table above that would delete, move, or rename it, or change its category or Automatic Torrent Management. This includes a write to `all` torrents, a write to several torrents of which one is held, the removal of a category that a held torrent has, a category path change that would move a held torrent under Automatic Torrent Management, and a preference save (`/api/v2/app/setPreferences`) with a new default save path or download path while a held torrent uses Automatic Torrent Management. qui answers `409 Conflict` with the reason, for example `a Transfer holds this torrent`, and sends nothing of the request to qBittorrent, so Sonarr, Radarr, and other apps log a failed call. If qui cannot reach qBittorrent to check the torrents, it answers `503 Service Unavailable`. If a torrent is held and qui cannot read the request, it answers `400 Bad Request`.

A write in the table above that can delete, move, or rename the files of a [Share](./shares.md)'s real torrent ends that Share first, as the same change in qui does.

qui forwards all other endpoints unchanged to qBittorrent.
