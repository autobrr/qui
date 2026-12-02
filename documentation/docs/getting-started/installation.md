---
sidebar_position: 1
title: Install qui, the web UI for qBittorrent
sidebar_label: Installation
description: Install qui on Linux with one command, download the binary for Linux, macOS, or Windows, or run the Docker image.
---

# Installation

## Quick install (Linux x86_64)

```bash
# Download and extract the latest release
wget $(curl -s https://api.github.com/repos/autobrr/qui/releases/latest | grep browser_download_url | grep linux_x86_64 | cut -d\" -f4)
```

### Unpack

Extract the archive to `/usr/local/bin`:

```bash
tar -C /usr/local/bin -xzf qui*.tar.gz qui
```

If the command fails with a permission error, run it again with `sudo`. If you do not have root, or you are on a shared system, extract qui to a directory in your home directory, for example `~/.bin`.

## Manual download

Download the latest release for your platform from the [releases page](https://github.com/autobrr/qui/releases). Windows users should follow the [Windows guide](./windows.md). For containers, see the [Docker guide](./docker.md), and for shared seedboxes, the [seedbox installers](./seedbox-installers.md).

On Linux or macOS, extract the archive:

```bash
tar -xzf qui*.tar.gz qui
```

## Run

If you extracted the archive to `/usr/local/bin`, the binary is on your PATH:

```bash
qui serve
```

If you extracted to `~/.bin` or downloaded the archive by hand, change to that directory first:

```bash
chmod +x qui
./qui serve
```

The web interface is available at http://localhost:7476. To change the port or other settings, see [environment variables](../configuration/environment.md).

## Updating

On Windows, follow [Updating](./windows.md#updating) in the Windows guide.

### Update channel

Pick **Stable** or **Nightly** in **Settings → Application → Updates → Update channel**.

- **Stable** offers tagged releases.
- **Nightly** offers a signed GitHub pre-release built from the development branch each night it changed (for example `v1.38.0-nightly.20261201`, the next minor version and date).

Nightly builds get the same update notice, signature check, self-update, and **What's new** with **Highlights** as stable releases. An AI writes nightly **Highlights** without review.

Until you pick a channel, a nightly binary or the `:nightly` image checks **Nightly**, and every other build checks **Stable**.

Switching to **Stable** never downgrades, because a nightly can change the database in ways older releases cannot read. qui stays on that build until a newer stable release ships (`v1.38.0` after `v1.38.0-nightly.20261201`), then offers it.

`qui update` from the shell follows the running build's channel, not this setting. In a container, the setting picks which update qui shows. To move a container to nightlies, use the `:nightly` image (see the [Docker guide](./docker.md#image-tags)).

### Update from the web UI

When a new release is available, the sidebar shows **Update to** and the new version. On a phone, the menu in the bottom bar shows **Update Available**. Click it to see **What's new** in that release, then click **Install update**. You can also click **What's new** or **Install update** in the **Update status** row of **Settings → Application**. The install dialog shows the current version and the new version. After you confirm, qui downloads the release, checks its signature, replaces its binary, and restarts. The page reloads when qui is back.

When the version that runs is the newest release on your update channel, for example after an image watcher updated the container, **Settings → Application** shows **What's new** next to the version. It opens the notes of that release. The version at the bottom of the sidebar opens the same notes. When the sidebar is collapsed to icons, the **…** menu at its bottom has **What's new**.

After qui starts on a newer version than it ran before, the sidebar shows **What's new** with **Updated to** and the version, as soon as the update check finds the notes of that release. The first start of a version with this row shows it too, when qui finds an existing database. A new install shows no row. The row does not show while a newer release is available. On a phone, the **Settings** tab of the bottom bar shows a sparkle badge, and its menu shows **What's new**. With the sidebar hidden, the button that shows the sidebar gets a mark and **What's new** in its tooltip. The row goes away on every browser once you open those notes, from the row, the sidebar version, or Settings, or close the row.

When a new release is available, qui shows **Install update** for every setup. If automatic installation is unavailable, the dialog explains why. It gives manual update steps and a link to the relevant guide.

Automatic installation requires all of these conditions:

- qui does not run in a container. To update a container, pull a new image.
- The running version is a release build, not a local or develop build.
- qui can write to the directory of its binary. If root owns that directory and qui runs as another user, use `sudo qui update`.
- Update checks are on (`checkForUpdates`), and `disableSelfUpdate` is not `true`. See the [configuration reference](../configuration/reference.md).

While qui checks update support, **Install update** is disabled. If the support check fails, open the dialog and click **Retry**. No update starts until the check succeeds and you confirm installation.

If the update fails before qui replaces its binary, the dialog shows the error and qui keeps running on the old version.

### Update from the shell

The `qui update` command downloads and installs the latest release:

```bash
qui update
```

If you installed qui to `/usr/local/bin` with `sudo`, run `sudo qui update`. If the binary is not on your PATH, run `./qui update` from its directory.

### Roll back an update

Both update methods keep the previous binary as `qui-v<old version>.bak` in the directory of the binary. Each update deletes older backups. The web UI shows the exact rollback command when qui does not answer 60 seconds after an update. The shell update prints it.

To roll back, stop qui, move the backup back, and start qui again. Replace `1.30.0` with the version in the backup file name, and `/usr/local/bin` with the directory of your binary:

```bash
mv "/usr/local/bin/qui-v1.30.0.bak" "/usr/local/bin/qui"
```

On Windows, follow [Roll back an update](./windows.md#roll-back-an-update) in the Windows guide.

:::warning
If you want a full rollback, back up the qui config directory before you update. A new version can migrate the database, which changes its structure. The old version cannot always read a migrated database, and a move of the backup binary does not undo a migration.
:::

## First setup

1. Open your browser at http://localhost:7476
2. Create your account
3. Add your qBittorrent instances
4. Manage your torrents

Create the account before you expose qui to the Internet, and read [Sessions](../configuration/reference.md#sessions) before you put qui behind HTTPS.
