import type { SortedPeer } from "@/types"
import { describe, expect, it } from "vitest"
import { canBanPeer } from "./torrent-peer-address"

const peer = (value: Partial<SortedPeer> & Pick<SortedPeer, "key">): SortedPeer => ({
  progress: 0,
  ...value,
})

describe("torrent peer addresses", () => {
  it.each([
    { name: "IPv4", value: peer({ key: "198.51.100.7:6881", ip: "198.51.100.7", port: 6881 }), bannable: true },
    { name: "IPv6", value: peer({ key: "[2001:db8::7]:6881", ip: "2001:db8::7", port: 6881 }), bannable: true },
    { name: "I2P", value: peer({ key: "exampledestination.b32.i2p" }), bannable: false },
  ])("bans a $name peer only when it has an IP and a port", ({ value, bannable }) => {
    expect(canBanPeer(value)).toBe(bannable)
  })
})
