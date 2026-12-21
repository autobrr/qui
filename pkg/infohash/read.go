// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package infohash

import (
	"bytes"

	"github.com/autobrr/go-torrent/metainfo"
)

func OfMetaInfo(mi *metainfo.MetaInfo, info *metainfo.Info) (v1, v2 Hash) {
	v1 = Hash{hex: mi.HashInfoBytes().HexString()}
	if info.HasV2() {
		v2 = Hash{hex: metainfo.HashV2Bytes(mi.InfoBytes).HexString()}
	}
	return v1, v2
}

func FromTorrent(data []byte) ([]Hash, error) {
	mi, err := metainfo.Load(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	info, err := mi.UnmarshalInfo()
	if err != nil {
		return nil, err
	}
	return NewSet(OfMetaInfo(mi, &info)).Hashes(), nil
}

func FromMagnet(link string) ([]Hash, error) {
	magnet, err := metainfo.ParseMagnetUri(link)
	if err != nil {
		return nil, err
	}
	var v1, v2 Hash
	if !magnet.InfoHash.IsZero() {
		v1 = Hash{hex: magnet.InfoHash.HexString()}
	}
	if !magnet.InfoHashV2.IsZero() {
		v2 = Hash{hex: magnet.InfoHashV2.HexString()}
	}
	return NewSet(v1, v2).Hashes(), nil
}
