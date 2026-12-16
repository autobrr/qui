---
sidebar_position: 18
title: Incognito mode for screen sharing
sidebar_label: Incognito Mode
description: Disguise torrent names, trackers, and save paths for screen sharing, or turn the whole app into a spreadsheet with a disguise theme.
---

# Incognito Mode

Incognito mode disguises your torrent data so you can share your screen. qui replaces torrent names with Linux ISO names. It also replaces categories, tags, trackers, and save paths with matching fake values.

The disguise is display-only. qui does not change any data in qBittorrent. While the page stays open, each real value gets the same fake value on every screen (table, details, cross-seed tab, Statistics, Workflows, and sidebar). Two real values never share a fake value. When the fake names run out, qui reuses names from the start of the list with a number, for example `linuxtracker-2.org`. Fake values can differ after a page reload.

## Turn it on

Incognito mode is one global toggle:

- On the torrent list, click the eye icon in the status bar at the bottom. Put the pointer on the button to see whether incognito mode is off or on.
- On a phone, tap **More** in the bottom bar, open **Appearance**, and turn on **Incognito**. This works on every page. In the torrent view, the **Incognito** button does the same.
- The eye button in the page header and **Turn on incognito mode** on a key under **Settings > Client proxy** toggle the same setting.

qui saves the toggle with your client settings and syncs it to the server. The setting applies across tabs and browsers, and it is off by default.

## What it hides

| Data | Shown instead |
|------|---------------|
| Torrent names | Linux ISO names, for example `debian-12.7.0-amd64-DVD-1.iso` |
| Categories | Linux-themed categories, for example `distributions` and `server-editions` |
| Tags | Linux-themed tags, for example `lts` and `rolling-release` |
| Trackers | Linux mirror domains, for example `mirrors.kernel.org` |
| Save paths | Linux paths, for example `/home/downloads/distributions` |
| File and folder names | Linux ISO and distribution names |
| Torrent metadata | Fake "Created by", comment, and info hash |
| Release groups on the Statistics page | Linux release teams, for example `Debian CD Images Team` |
| Peer addresses | `192.168.x.x` with masked ports |
| Instance hosts and external IP addresses on the Dashboard | `••••••` |
| Ratios | Fake numbers |

The filter sidebar shows the real counts. Its categories, tags, and trackers are your real ones with fake names, so clicking one filters the list as usual.

The path fields of the **Add torrent** and **Set location** dialogs start empty and show the fake current path as a hint. A path you pick from the suggestions also shows as a fake hint, and a path you type shows as you type it. Error messages in the orphan scan preview and in the runs of the orphan scan overview can name a path, so they read **Hidden in incognito mode**.

Turning incognito mode on empties **Recent messages**, and the list keeps no message while incognito mode stays on. A message can still name a torrent while it shows, but it is gone from the screen once it closes.

qui blurs some values instead of replacing them:

- Instance hosts in the list under **Settings > Instances**
- External IP addresses in the status bar
- Instance hosts and proxy URLs under **Settings > Client proxy**

## What it does not hide

Sizes, speeds, progress, states, dates, and instance names stay real. Incognito mode is a visual disguise for casual viewers, not a privacy control.

:::warning
Copied values and exported `.torrent` files keep the real values. Copy actions (for example, **Copy names** and **Copy full paths**) copy the real names and paths, and an exported `.torrent` file keeps its real file name. Do not paste copied values into a shared screen or share exported files.
:::

## Spreadsheet disguise themes

The **Spreadsheet** and **Spreadsheet Classic** themes make qui look like a spreadsheet app. Spreadsheet Classic renders a 2003-era look and is light-only. Both need the same license that unlocks [custom themes](./custom-themes.md).

Select them under **Settings → Themes**. While one is active, qui renders spreadsheet chrome:

| Element | What it does |
|---------|--------------|
| Ribbon tabs | Tabs such as **File**, **Home**, and **Data** across the top. Each tab is a real navigation target: **File** opens Settings, **Home** opens your first active instance, and the rest map to qui pages. Spreadsheet Classic renders a 2003-era menu bar with different names. There, **Data** opens your first active instance. |
| Formula bar | The name box shows the cell reference `A1`, or the selected row count such as `3R`. The `fx` input filters the torrent list, the same as the header search. |
| Sheet tabs | Tabs at the bottom, one per active instance. The **+** tab opens instance management. |
| Tab title | The browser tab reads `Book1.xlsx` (`Book1.xls` for Classic) and the favicon becomes a spreadsheet grid. |
| Renamed labels | Navigation entries, table headers, and filter labels use office words: Seeds becomes Sources, Peers becomes Links, Ratio becomes Yield, and ETA becomes Due. These strings stay English in every UI language. |

The spreadsheet chrome only renders on desktop-width screens. The ribbon tabs render on every page. The formula bar and the sheet tabs render only on the torrent list. Dialogs, configuration pages, and toasts keep their real names.

While a spreadsheet theme is active, incognito mode switches its vocabulary from Linux ISOs to office documents. Torrent names become spreadsheet files, for example `Q1 Budget Consolidation v3.xlsx`. Categories become departments such as `Finance`, and trackers become internal file servers such as `fileserver-01.corp.internal`.

:::note
A spreadsheet theme disguises the app chrome, not your data. Real torrent names stay visible until you also turn on incognito mode.
:::
