import type { TorrentPeer } from "@/types"

export function canBanPeer(peer: TorrentPeer): boolean {
  return peer.ip !== undefined && peer.port !== undefined
}
