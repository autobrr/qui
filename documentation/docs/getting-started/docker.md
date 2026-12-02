---
sidebar_position: 3
title: Run qui in Docker with docker compose
sidebar_label: Docker
description: Run qui with Docker Compose or docker run, with the volumes and environment variables it needs.
---

import CodeBlock from '@theme/CodeBlock';
import DockerCompose from '!!raw-loader!@site/../distrib/docker/docker-compose.yml';
import DockerComposePostgres from '!!raw-loader!@site/../distrib/docker/docker-compose.postgres.yml';
import LocalFilesystemDocker from "../_partials/_local-filesystem-docker.mdx";

# Docker

## Docker Compose

<CodeBlock language="yaml" title="docker-compose.yml">{DockerCompose}</CodeBlock>

```bash
docker compose up -d
```

## Docker Compose (Postgres)

<CodeBlock language="yaml" title="docker-compose.postgres.yml">{DockerComposePostgres}</CodeBlock>

```bash
docker compose -f docker-compose.postgres.yml up -d
```

## Standalone

```bash
docker run -d \
  -p 7476:7476 \
  -v $(pwd)/config:/config \
  ghcr.io/autobrr/qui:latest
```

## macOS container

On macOS, [Apple Container](https://github.com/apple/container/releases) runs the same image. Create the host folders first, then use `container` in place of `docker`:

```bash
container run -d \
  -p 7476:7476 \
  -v $(pwd)/config:/config \
  ghcr.io/autobrr/qui:latest
```

## Image tags

Pull images from `ghcr.io/autobrr/qui` using one of these tags:

| Tag | Build |
| --- | --- |
| `:latest` | The latest stable release. |
| `:v1.37.2` (version tag) | Pins one stable release. |
| `:nightly` | The latest nightly build. |
| `:v1.38.0-nightly.20261201` (dated tag) | Pins one nightly. qui keeps the three newest nightlies and deletes older nightly tags. |
| `:develop` | A build of each push to the development branch, without release notes. |

## Permissions

By default, the container runs as root. You can run qui as a different user in two ways. Use one or the other, not both.

With either method, qui needs write access to more than `/config`. Cross-seed hardlink and reflink mode create files in their base directory, and orphan scan deletes files from your scan paths. Those paths live on the data volumes (see [Local filesystem access](#local-filesystem-access)). Run qui as the user that owns that data, or as a member of its group.

### `user:` (standard Docker)

Set `user:` in compose, or `--user` in docker run. Docker starts the container as that user.

```yaml title="docker-compose.yml"
services:
  qui:
    image: ghcr.io/autobrr/qui:latest
    user: "1000:1000"
    volumes:
      - ./qui:/config
    ports:
      - "7476:7476"
```

If you use this method, make sure that the host folder mounted at `/config` is writable for that user:

```bash
chown -R 1000:1000 ./qui
```
### PUID/PGID (automatic ownership)

Set both `PUID` and `PGID` environment variables. If you set only one variable, the container refuses to start. The entrypoint then:

1. Creates a user and a group with those IDs
2. Corrects the owner of every file under `/config` that does not match those IDs
3. Runs qui as that user

The result matches `user:`, but the entrypoint corrects the ownership of `/config` for you. If `/config` still contains root-owned files from an earlier run, or if the host folder has the wrong owner, this fixes the ownership.

```yaml title="docker-compose.yml"
services:
  qui:
    image: ghcr.io/autobrr/qui:latest
    environment:
      PUID: "1000"
      PGID: "1000"
    volumes:
      - ./qui:/config
    ports:
      - "7476:7476"
```

```bash
docker run -d \
  -e PUID=1000 \
  -e PGID=1000 \
  -p 7476:7476 \
  -v $(pwd)/config:/config \
  ghcr.io/autobrr/qui:latest
```

:::note
Do not combine `user:` with `PUID`/`PGID`. If the container does not start as root, the entrypoint cannot create users or change ownership. If you switch to `PUID`/`PGID`, remove any `user:` or `--user` setting first.
:::

The entrypoint walks `/config` only, never your data volumes. As a result, a wrong `PUID` cannot chown your media library. A switch from root needs one manual step for the same reason. If qui already created hardlink or reflink trees as root, chown those directories once yourself:

```bash
find /data/cross-seed -type d -exec chown 1000:1000 {} +
```

Chown the directories only. Hardlinked files share their inode with the source download. If you run a recursive `chown -R`, that command also changes the owner of your library files. qui needs write access to the directories only.

### UMASK

Optional. The qui binary reads `UMASK` at startup and applies it to new files and directories, such as cross-seed hardlink and reflink trees. If the value is not valid octal in the range 000 to 777, qui logs a warning and keeps the inherited umask.

The binary applies `UMASK`, not the entrypoint. As a result, `UMASK` works with both methods above. If you start a non-root container with `user:` or `--user`, `UMASK` also works.

Common values:

- `022`: owner read/write, group and others read-only (typical default)
- `002`: owner and group read/write, others read-only (group-writable)
- `077`: owner only, no access for group and others (private)

Two exceptions:

- Regardless of `UMASK`, qui always creates security-sensitive files (the database, `config.toml`, backup manifests) with owner-only mode (`0600`).
- Hardlinked files share the inode with the source file. They keep the owner and permissions of the original download. See [Directory permissions and umask](../features/cross-seed/troubleshooting.md#directory-permissions-and-umask).

## Local filesystem access

<LocalFilesystemDocker />

## Unraid

The release workflow builds images for `linux/amd64`, `linux/arm64`, and ARM v6/v7, and publishes them to `ghcr.io/autobrr/qui`. The container runs on Unraid without extra steps.

### Deploy from the Docker tab

1. Open **Docker → Add Container**
2. Set **Name** to `qui`
3. Set **Repository** to `ghcr.io/autobrr/qui:latest`
4. Keep the default **Network Type** (`bridge` works for most setups)
5. Add a port mapping: **Host port** `7476` → **Container port** `7476`
6. Add a path mapping: **Container Path** `/config` → **Host Path** `/mnt/user/appdata/qui`
7. Enable **Advanced View** (top right)
8. Set **Icon URL** to `https://raw.githubusercontent.com/autobrr/qui/main/web/public/icon.png`
9. Set **WebUI** to `http://[IP]:[PORT:7476]`
10. Add environment variables `PUID` = `99` and `PGID` = `100`. The entrypoint then corrects the ownership of `/config` and runs qui as uid 99 (`nobody` on Unraid). If **Extra Parameters** contains `--user`, remove it first. If qui ran as root before, fix your data directories once (see [Permissions](#permissions))
11. (Optional) add environment variables for advanced configuration (for example `QUI__BASE_URL`, `QUI__LOG_LEVEL`, `TZ`)
12. Click **Apply** to pull the image and start the container

By default, the `/config` mount stores `config.toml`, logs, the tracker icon cache, and other runtime assets. If you use the default SQLite engine, qui stores `qui.db` there too. An absolute `logPath` or a custom `dataDir` moves those files. `config.toml` always stays in `/config` (see the [configuration reference](../configuration/reference.md)). Point the mount at your appdata share so your configuration survives upgrades.

qui logs to stdout by default. Read the logs under **Docker → qui → Logs**. If you configure a relative log file path, qui writes it under `/config`.

### Updating

- Pull a newer `latest` image with Unraid's **Check for Updates** action
- If you pinned a version tag, edit the repository field to the new tag
- Restart the container after the image update to load the new binary

## Updating

```bash
docker compose pull && docker compose up -d
```

## Roll back an update

:::warning
Restoring a copy of the database drops every change made since the update, brings back changed or revoked credentials and ended Shares, and keeps **Nightly** as the update channel if you switched before the update. See [Roll back an update](./installation.md#roll-back-an-update) for the full list of what changes.
:::

### SQLite

Before qui v1.38.0 or newer applies a database migration to a SQLite database that already holds data, it saves a copy of the database in the folder or volume mounted at `/config` (for example `./qui` with the compose file in this guide), or in the `dataDir` folder if `dataDir` is set in `config.toml` or in `QUI__DATA_DIR`. See [Roll back an update](./installation.md#roll-back-an-update) for how copies are named and how many qui keeps.

Look in the host folder mounted at `/config` (or the host folder of your `dataDir`) for the copy named after the version you go back to, for example `qui-v1.38.0.db` for v1.38.0. To go back to v1.37.x or older, use the date-named copy (for example `qui-2026-12-02.db`). When qui refuses to start and names a copy, restore that copy. Do not restore a copy of another version: an older copy also drops the changes of earlier updates. If there is no such copy, skip step 2 and only pin the older image tag. qui v1.38.0 and newer then start if the database needs no copy, or refuse and name the copy to restore. Do not start v1.37.x or older without its date-named copy: those releases do not check, and can fail later with errors such as `no such column`.

1. Stop the container:

   ```bash
   docker compose stop qui
   ```

   If you run Docker without Compose, run `docker stop` with the name of the container. `docker ps` lists the names.

2. On the host, in the folder mounted at `/config`, move the current database aside and put the copy of the database in its place. Replace `./qui` with the host folder mounted at `/config` (or your `dataDir` folder) and `1.38.0` with the version in the name of the copy (or use the date-named copy for v1.37.x and older):

   ```bash
   (
     cd ./qui &&
     test -e qui-v1.38.0.db &&
     aside="qui.db.after-update-$(date +%Y-%m-%d-%H%M%S)" &&
     test ! -e "$aside" &&
     mv qui.db "$aside" &&
     if [ -e qui.db-wal ]; then mv qui.db-wal "$aside-wal"; fi &&
     if [ -e qui.db-shm ]; then mv qui.db-shm "$aside-shm"; fi &&
     mv qui-v1.38.0.db qui.db
   )
   ```

   The parentheses run the commands in a subshell, so your shell stays in the folder you started from and the commands of step 4 find `docker-compose.yml` and the same `$(pwd)` as before. If `root` or the container user owns the files, put `sudo` before each `mv` or run the commands as that user. `qui.db`, `qui.db-wal`, and `qui.db-shm` move together so a leftover `qui.db-wal` from the newer version does not corrupt the restored database. Keep the moved-aside files until the old version runs well, then delete them.

3. Pin a stable image tag in the `image:` line of `docker-compose.yml`, for example `ghcr.io/autobrr/qui:v1.38.0`. Do not roll back to a nightly tag: qui keeps only the three newest nightly tags and deletes older ones. `:latest` moves to each new release, so keep the version tag until you want to update again. Without Compose, use the tag in your `docker run` command in step 4.

4. Start the container again:

   ```bash
   docker compose up -d
   ```

   Without Compose, remove the stopped container with `docker rm`, then run your `docker run` command again with the pinned tag and the same options.

### Postgres

qui keeps no copy of a Postgres database. Before each update, save a dump of the database with `pg_dump`.

Running `pg_dump` and `pg_restore` inside the Postgres container matches the major version of the Postgres server. A newer `pg_restore` fails on an older server with the error `unrecognized configuration parameter "transaction_timeout"`.

Before you update, finish or cancel each Transfer. After a restore, qui resumes each Transfer that was not finished in the dump, also one that finished or that you cancelled after the dump.

With `docker-compose.postgres.yml` from this guide (service `postgres`, user `qui`, database `qui`), save a dump before you update:

```bash
docker compose -f docker-compose.postgres.yml exec -T postgres pg_dump -U qui --format=custom qui > qui-before-update.dump
```

To roll back:

1. Stop `qui`, rename the newer database aside, create an empty `qui` database owned by `qui`, and restore the dump into it:

   ```bash
   docker compose -f docker-compose.postgres.yml stop qui &&
   docker compose -f docker-compose.postgres.yml exec -T postgres psql -U qui -d postgres -c 'ALTER DATABASE qui RENAME TO qui_after_update' -c 'CREATE DATABASE qui OWNER qui' &&
   docker compose -f docker-compose.postgres.yml exec -T postgres pg_restore -U qui -d qui --no-owner < qui-before-update.dump
   ```

   Replace `qui` with your database name and user if you changed them in the compose file.

2. Pin a stable image tag in the `image:` line of `docker-compose.postgres.yml`, for example `ghcr.io/autobrr/qui:v1.38.0`. Do not roll back to a nightly tag, and keep the version tag until you want to update again.

3. Start qui again:

   ```bash
   docker compose -f docker-compose.postgres.yml up -d
   ```
