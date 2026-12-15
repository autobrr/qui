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

If you have not chosen a channel, qui checks **Stable** until you start a nightly binary or the `:nightly` image. It then saves **Nightly** and keeps offering nightlies after a stable update until you choose **Stable**.

Switching to **Stable** never downgrades, because a nightly can change the database in ways older releases cannot read. qui stays on that build until a newer stable release ships (`v1.38.0` after `v1.38.0-nightly.20261201`), then offers it. Before a nightly migrates a SQLite database, qui saves a copy of the database that the stable release can open. To return to **Stable** without waiting, follow [Roll back an update](#roll-back-an-update).

`qui update` from the shell follows the running build's channel, not this setting. In a container, the setting picks which update qui shows. To move a container to nightlies, use the `:nightly` image (see the [Docker guide](./docker.md#image-tags)).

### Update from the web UI

When a new release is available, the sidebar shows **Update to** and the new version. On a phone, the menu in the bottom bar shows **Update Available**. Click it to see **What's new** in that release, then click **Install update**. You can also click **What's new** or **Install update** in the **Update status** row of **Settings → Application**. The install dialog shows the current version and the new version. After you confirm, qui downloads the release, checks its signature, replaces its binary, and restarts. The page reloads when qui is back.

When the version that runs is the newest release on your update channel, for example after an image watcher updated the container, **Settings → Application** shows **What's new** next to the version. It opens the notes of that release. The version at the bottom of the sidebar opens the same notes. When the sidebar is collapsed to icons, the **…** menu at its bottom has **What's new**.

After qui starts on a newer version than it ran before, the sidebar shows **What's new** with **Updated to** and the version, as soon as the update check finds the notes of that release. The first start of a version with this row shows it too, when qui finds an existing database. A new install shows no row. The row does not show while a newer release is available. On a phone, the **More** tab of the bottom bar shows a sparkle badge, and its menu shows **What's new**. With the sidebar hidden, the button that shows the sidebar gets a mark and **What's new** in its tooltip. The row goes away on every browser once you open those notes, from the row, the sidebar version, or Settings, or close the row.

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

Both update methods keep the previous binary as `qui-v<old version>.bak` in the directory of the binary. Each update keeps only the newest `.bak` and deletes older backups.

The web UI shows a rollback command when qui does not answer 60 seconds after an update, and `qui update` prints the same command. That command moves only the binary back. qui v1.38.0 and newer refuse to start on a database that a newer qui migrated. The error names the newer version and the copy of the database to restore, with a link to this section. Releases v1.37.x and older start anyway on a migrated database and can fail later with errors such as `no such column`.

On Windows, follow [Roll back an update](./windows.md#roll-back-an-update) in the Windows guide. In Docker, follow [Roll back an update](./docker.md#roll-back-an-update) in the Docker guide.

:::warning
Restoring a copy of the database drops every change made since the update: settings, instances, automations, run history, and so on.

- **Passwords and API keys:** Any password, API key, or client API key changed or revoked after the update comes back as it was. Change or revoke it again.
- **Shares:** A Share (which gives the files of one torrent to someone whose client qui does not manage) that ended after the update comes back. Stop it again.
- **Transfers:** A Transfer (which moves torrents between two qBittorrent instances) that was not finished when qui saved a SQLite copy shows as failed with the reason `qui restored an older copy of the database`. It does not resume. Click **Retry** to start it again. A helper torrent from that Transfer may stay in qBittorrent; remove it there by hand. Files that the Transfer already wrote on the target stay there. A Postgres dump does not mark Transfers as failed: see [Postgres](#postgres).
- **Update channel:** If you switched to **Nightly** before the update, the copy still has **Nightly** as the update channel. Set **Settings → Application → Updates → Update channel** back to **Stable**, or qui offers the next nightly again.
:::

#### Restore the copy of the database

Look in the data folder (`~/.config/qui` on Linux and macOS, the `--config-dir` folder if you start qui with it, or your `dataDir` folder) for the copy named after the version you go back to: `qui-v1.38.0.db` for `qui-v1.38.0.bak`. To go back to v1.37.x or older, use the date-named copy (for example `qui-2026-12-02.db`). When qui refuses to start and names a copy, restore that copy. Do not restore a copy of another version: an older copy also drops the changes of earlier updates. If there is no such copy, skip step 2 and move only the binary back. qui v1.38.0 and newer then start if the database needs no copy, or refuse and name the copy to restore. Do not start v1.37.x or older without its date-named copy: those releases do not check, and can fail later with errors such as `no such column`.

Follow these steps on Linux and macOS when you use SQLite:

1. Stop qui.
2. Move the current database aside and put the copy in its place. Replace `~/.config/qui` with your data folder if `dataDir` or `--config-dir` is set, and `1.38.0` with the version in the name of the copy (or use the date-named copy for v1.37.x and older):

   ```bash
   cd ~/.config/qui &&
   test -e qui-v1.38.0.db &&
   aside="qui.db.after-update-$(date +%Y-%m-%d-%H%M%S)" &&
   test ! -e "$aside" &&
   mv qui.db "$aside" &&
   if [ -e qui.db-wal ]; then mv qui.db-wal "$aside-wal"; fi &&
   if [ -e qui.db-shm ]; then mv qui.db-shm "$aside-shm"; fi &&
   mv qui-v1.38.0.db qui.db
   ```

   `qui.db`, `qui.db-wal`, and `qui.db-shm` move together to a new name with the date and time, so SQLite keeps them paired and no file is overwritten. A `qui.db-wal` of the newer version left next to the restored copy, which a crash often leaves, can corrupt it. Each command runs only if the one before it succeeded (`&&`). Keep the moved-aside files until the old version runs well, then delete them.
3. If you have not yet moved the binary back, do it now. Replace `1.38.0` with the version in the backup file name and `/usr/local/bin` with the directory of your binary:

   ```bash
   mv "/usr/local/bin/qui-v1.38.0.bak" "/usr/local/bin/qui"
   ```

   If the `.bak` file for the version you want is gone, download that release from [GitHub Releases](https://github.com/autobrr/qui/releases).
4. Start qui.

#### How the copy of the database works

When qui v1.38.0 or newer starts and is about to apply a database migration to a SQLite database that already holds data, it first saves a copy of the database. Updates that apply no migration make no copy, and a new, empty database gets no copy. This works for every install method: web UI updates, `qui update`, Docker, packages, and manual downloads.

The copy sits in the folder that holds `qui.db`: the config folder (`~/.config/qui` on Linux and macOS, `%APPDATA%\qui` on Windows, `/config` in Docker, or the `--config-dir` folder), or the `dataDir` folder when `dataDir` is set in `config.toml` or in `QUI__DATA_DIR`.

- **Release builds:** `qui-v<version>.db` names the version that ran before the update, so `qui-v1.38.0.db` pairs with the binary backup `qui-v1.38.0.bak` (`qui-v1.38.0.bak.exe` on Windows).
- **Updates from v1.37.x and older:** The first update from v1.37.x or older names the copy after the date in UTC, for example `qui-2026-12-02.db`. Restore that date-named copy to roll back to v1.37.x or older. If you ran a nightly build before you updated, the date-named copy can also hold the database changes of that nightly.
- **Unversioned builds:** A build without a release version, for example a `:develop` image, creates `qui-unversioned-<date>.db`.

qui keeps at most two copies: the newest one, and the newest one that a stable release can open. If you run **Nightly**, you can always return to the stable release you came from. Once qui keeps a copy named after a stable release, it deletes the date-named copy, and qui keeps no copy for a return to v1.37.x or older.

If qui cannot save the copy, for example because the disk is full, it updates the database anyway and shows a notice in qui: `qui could not save a copy of the database for this update, so there is no way back to the previous version.`

#### Postgres

qui keeps no copy of a Postgres database. Before each update, save a dump of the database with `pg_dump`. qui v1.38.0 and newer refuse to start on a Postgres database that a newer qui migrated, and the error points to that dump.

Run `pg_dump` and `pg_restore` of the same major version as your Postgres server, for example inside the Postgres container. A newer `pg_restore` fails on an older server with the error `unrecognized configuration parameter "transaction_timeout"`.

Before you update, finish or cancel each Transfer, then save a dump. After a restore, qui resumes each Transfer that was not finished in the dump, also one that finished or that you cancelled after the dump.

```bash
pg_dump -h localhost -U qui --format=custom --file=qui-before-update.dump qui
```

To roll back a Postgres database:

1. Stop qui.
2. Rename the newer database aside, create an empty `qui` database owned by the qui user, and restore the dump into it. Renaming and creating the database needs a user that can create databases, such as `postgres`:

   ```bash
   psql -h localhost -U postgres -d postgres -c 'ALTER DATABASE qui RENAME TO qui_after_update' -c 'CREATE DATABASE qui OWNER qui' &&
   pg_restore -h localhost -U qui -d qui --no-owner qui-before-update.dump
   ```

   Replace `qui` with your database name and user (`databaseName` and `databaseUser`, or the names in `databaseDsn`). If Postgres runs on another host or port, replace `localhost` with its host and add `-p` with its port (`databaseHost` and `databasePort`, or the ones in `databaseDsn`), here and in the `pg_dump` command.
3. Put the old binary back: move the `.bak` file back, or download that release from [GitHub Releases](https://github.com/autobrr/qui/releases).
4. Start qui.

## First setup

1. Open your browser at http://localhost:7476
2. Create your account
3. Add your qBittorrent instances
4. Manage your torrents

Create the account before you expose qui to the Internet, and read [Sessions](../configuration/reference.md#sessions) before you put qui behind HTTPS.
