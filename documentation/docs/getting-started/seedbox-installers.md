---
sidebar_position: 2
title: Install qui on a seedbox
sidebar_label: Seedbox Installers
description: One-line qui installers for Ultra.cc, Whatbox, Feral, Seedhost, Bytesized, and HostingByDesign.
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Seedbox installers

One-line installers for popular seedbox providers. Each script configures qui for the provider's environment. If your provider is not listed, follow the [manual install](./installation.md) and set a [base URL](../configuration/base-url.md) if you run qui under a subpath.

<Tabs>
  <TabItem value="feral" label="Feral" default>
    ```bash
    wget -O installer.sh https://get.autobrr.com/qui/feral && chmod +x installer.sh && ./installer.sh
    ```
  </TabItem>
  <TabItem value="seedhost" label="Seedhost">
    ```bash
    wget -O installer.sh https://get.autobrr.com/qui/seedhost && chmod +x installer.sh && ./installer.sh
    ```
  </TabItem>
  <TabItem value="ultra" label="Ultra.cc">

```bash
wget -O installer.sh https://get.autobrr.com/qui/ultra && chmod +x installer.sh && ./installer.sh
```

The installer sets up qui as a systemd user service (`qui.service`). Over SSH, check whether it is running (`Active: active (running)`), restart it, or view its log:

```bash
# Check if qui is running
systemctl --user status qui

# Restart qui
systemctl --user restart qui

# View recent logs
tail -n 50 ~/.apps/qui/logs/qui.log
```

  </TabItem>
  <TabItem value="whatbox" label="Whatbox">
    ```bash
    wget -O installer.sh https://get.autobrr.com/qui/whatbox && chmod +x installer.sh && ./installer.sh
    ```
  </TabItem>
  <TabItem value="hbd" label="HostingByDesign">

## HostingByDesign App Slots

Connect to your slot over SSH and run this command.

```bash
box install qui
```

Open `https://<server>/<username>/qui/` in your browser. Replace `<server>` and `<username>` with your slot's server name and username.

### Connect qBittorrent

If both apps run on the same slot, find the slot's private address and each app's port over SSH.

```bash
cat ~/.install/subnet.lock ~/.install/.qbittorrent.lock ~/.install/.qui.lock
```

1. In qui, open **Add instance**. Set **URL** to `http://10.x.y.254:<WebUI port>`.
2. Replace `10.x.y.254` with the address from `subnet.lock`. Use `PORT` from `.qbittorrent.lock` for the WebUI port. `TORRENT_PORT` is for BitTorrent traffic.
3. Set **Authentication** to **None**. qBittorrent allows connections from your slot's private network without a login.

The two containers share the host network, but qBittorrent's WebUI listens only on the `.254` address. It refuses connections to `localhost` and `127.0.0.1`. The hostname `qbittorrent.<username>` does not resolve either.

If qui runs elsewhere, try `https://<server>/qbittorrent/` for **URL**. Under **Advanced connection options**, turn on **HTTP basic auth**. Enter your slot login in **Basic auth username** and **Basic auth password** for the nginx proxy.

### Can't reach qui?

1. Check the path. Opening the port without `/<username>/qui/` returns HTTP 404.
2. Over SSH, run `cat ~/.install/.qui.lock`. Replace `<qui port>` with its `PORT` value and `<username>` with your slot username. HTTP 200 means qui is responding on the slot.

   ```bash
   curl -i http://$(cat ~/.install/subnet.lock):<qui port>/<username>/qui/health
   ```

3. If qui does not respond, run `box restart qui` and repeat the check. You can also use `box stop qui` and `box start qui`.

Leave `host`, `port` and `baseUrl` in `~/.config/qui/config.toml` alone. The container's `QUI__HOST`, `QUI__PORT` and `QUI__BASE_URL` environment variables override them.

`box install qui` runs qui in Docker. There is no `qui.service` or default `~/.config/qui/logs/` directory. Slot users cannot read the container logs.

## autobrr script only

If your plan has no `box` command, install qui over SSH with the autobrr script.

```bash
wget -O installer.sh https://get.autobrr.com/qui/hostingbydesign && chmod +x installer.sh && ./installer.sh
```

The autobrr script sets up qui as a systemd user service (`qui.service`). Over SSH, check whether it is running (`Active: active (running)`), restart it, or view its log:

```bash
# Check if qui is running
systemctl --user status qui

# Restart qui
systemctl --user restart qui

# View recent logs
tail -n 50 ~/.config/qui/logs/qui.log
```

  </TabItem>
  <TabItem value="bytesized" label="Bytesized">
    ```bash
    wget -O installer.sh https://get.autobrr.com/qui/bytesized && chmod +x installer.sh && ./installer.sh
    ```
    :::note
    This installer is untested.
    :::
  </TabItem>
</Tabs>
