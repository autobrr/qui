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

On HostingByDesign App Slots, use their built-in installer over SSH:

```bash
box install qui
```

For plans without `box`, or if you already installed qui with the autobrr script:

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
