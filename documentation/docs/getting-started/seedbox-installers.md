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

1. Log in to your slot over SSH and run this command.

   ```bash
   box install qui
   ```

2. Open `https://<server>/<username>/qui/` in your browser. Use your slot's server name and username.

### Connect qBittorrent

If qui and qBittorrent run on the same slot, keep your SSH session open.

1. Run this command to find the slot address and ports.

   ```bash
   cat ~/.install/subnet.lock ~/.install/.qbittorrent.lock ~/.install/.qui.lock
   ```

2. Look for the address ending in `.254` and the first `PORT` line. Your output will look like this.

   ```text
   10.x.y.254
   PORT=<WebUI port>
   TORRENT_PORT=<BitTorrent port>
   PORT=<qui port>
   ```

3. Run this command to combine the address and qBittorrent's WebUI port into a URL. It skips `TORRENT_PORT`.

   ```bash
   echo "http://$(cat ~/.install/subnet.lock):$(grep '^PORT=' ~/.install/.qbittorrent.lock | cut -d= -f2)"
   ```

4. In qui, open **Add instance**. Paste the result (`http://10.x.y.254:<WebUI port>`) into **URL**.
5. Set **Authentication** to **None**. qBittorrent accepts connections from your slot without a login.

Both apps share the same network, but qBittorrent only answers on the `.254` address. Connections to `localhost` or `127.0.0.1` fail, and the slot cannot find `qbittorrent.<username>` by name.

If qui runs elsewhere, try `https://<server>/qbittorrent/` in **URL**. Under **Advanced connection options**, turn on **HTTP basic auth**. Enter your slot username in **Basic auth username** and your slot password in **Basic auth password**.

### Can't reach qui?

- **404 in the browser?** Open `https://<server>/<username>/qui/`. The port alone leaves out the required `/<username>/qui/` path.
- **Page won't load?** Over SSH, run this check. It reads the port from `.qui.lock` and uses your SSH username. `HTTP 200` means qui is responding on the slot.

  ```bash
  curl -i "http://$(cat ~/.install/subnet.lock):$(grep '^PORT=' ~/.install/.qui.lock | cut -d= -f2)/$USER/qui/health"
  ```

- **No response?** Run `box restart qui` and repeat the check. To stop or start qui separately, use `box stop qui` or `box start qui`.
- **Can't find `qui.service` or the logs?** `box` runs qui in Docker. There is no systemd service or default `~/.config/qui/logs/` folder. Slot users cannot read the container logs.

Leave `host`, `port` and `baseUrl` unchanged in `~/.config/qui/config.toml`. The container's `QUI__HOST`, `QUI__PORT` and `QUI__BASE_URL` settings override them.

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
