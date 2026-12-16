// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"reflect"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
)

var (
	torrentInt64Getters = map[string]func(*qbt.Torrent) int64{
		"amount_left":                 func(t *qbt.Torrent) int64 { return t.AmountLeft },
		"completed":                   func(t *qbt.Torrent) int64 { return t.Completed },
		"connections_count":           func(t *qbt.Torrent) int64 { return t.ConnectionsCount },
		"connections_limit":           func(t *qbt.Torrent) int64 { return t.ConnectionsLimit },
		"creation_date":               func(t *qbt.Torrent) int64 { return t.CreationDate },
		"dl_limit":                    func(t *qbt.Torrent) int64 { return t.DlLimit },
		"dlspeed":                     func(t *qbt.Torrent) int64 { return t.DlSpeed },
		"downloaded":                  func(t *qbt.Torrent) int64 { return t.Downloaded },
		"downloaded_session":          func(t *qbt.Torrent) int64 { return t.DownloadedSession },
		"inactive_seeding_time_limit": func(t *qbt.Torrent) int64 { return t.InactiveSeedingTimeLimit },
		"max_inactive_seeding_time":   func(t *qbt.Torrent) int64 { return t.MaxInactiveSeedingTime },
		"max_seeding_time":            func(t *qbt.Torrent) int64 { return t.MaxSeedingTime },
		"num_complete":                func(t *qbt.Torrent) int64 { return t.NumComplete },
		"num_incomplete":              func(t *qbt.Torrent) int64 { return t.NumIncomplete },
		"num_leechs":                  func(t *qbt.Torrent) int64 { return t.NumLeechs },
		"num_seeds":                   func(t *qbt.Torrent) int64 { return t.NumSeeds },
		"piece_size":                  func(t *qbt.Torrent) int64 { return t.PieceSize },
		"pieces_have":                 func(t *qbt.Torrent) int64 { return t.PiecesHave },
		"pieces_num":                  func(t *qbt.Torrent) int64 { return t.PiecesNum },
		"reannounce":                  func(t *qbt.Torrent) int64 { return t.Reannounce },
		"seeding_time":                func(t *qbt.Torrent) int64 { return t.SeedingTime },
		"seeding_time_limit":          func(t *qbt.Torrent) int64 { return t.SeedingTimeLimit },
		"size":                        func(t *qbt.Torrent) int64 { return t.Size },
		"time_active":                 func(t *qbt.Torrent) int64 { return t.TimeActive },
		"total_size":                  func(t *qbt.Torrent) int64 { return t.TotalSize },
		"total_wasted":                func(t *qbt.Torrent) int64 { return t.TotalWasted },
		"trackers_count":              func(t *qbt.Torrent) int64 { return t.TrackersCount },
		"up_limit":                    func(t *qbt.Torrent) int64 { return t.UpLimit },
		"uploaded":                    func(t *qbt.Torrent) int64 { return t.Uploaded },
		"uploaded_session":            func(t *qbt.Torrent) int64 { return t.UploadedSession },
		"upspeed":                     func(t *qbt.Torrent) int64 { return t.UpSpeed },
	}
	torrentFloat64Getters = map[string]func(*qbt.Torrent) float64{
		"availability": func(t *qbt.Torrent) float64 { return t.Availability },
		"max_ratio":    func(t *qbt.Torrent) float64 { return t.MaxRatio },
		"popularity":   func(t *qbt.Torrent) float64 { return t.Popularity },
		"progress":     func(t *qbt.Torrent) float64 { return t.Progress },
		"ratio":        func(t *qbt.Torrent) float64 { return t.Ratio },
		"ratio_limit":  func(t *qbt.Torrent) float64 { return t.RatioLimit },
	}
	torrentBoolGetters = map[string]func(*qbt.Torrent) bool{
		"auto_tmm":                 func(t *qbt.Torrent) bool { return t.AutoManaged },
		"f_l_piece_prio":           func(t *qbt.Torrent) bool { return t.FirstLastPiecePrio },
		"force_start":              func(t *qbt.Torrent) bool { return t.ForceStart },
		"has_other_announce_error": func(t *qbt.Torrent) bool { return t.HasOtherAnnounceError },
		"has_tracker_error":        func(t *qbt.Torrent) bool { return t.HasTrackerError },
		"has_tracker_warning":      func(t *qbt.Torrent) bool { return t.HasTrackerWarning },
		"private":                  func(t *qbt.Torrent) bool { return t.Private },
		"seq_dl":                   func(t *qbt.Torrent) bool { return t.SequentialDownload },
		"super_seeding":            func(t *qbt.Torrent) bool { return t.SuperSeeding },
	}
	torrentStringGetters = map[string]func(*qbt.Torrent) string{
		"category":           func(t *qbt.Torrent) string { return t.Category },
		"comment":            func(t *qbt.Torrent) string { return t.Comment },
		"content_path":       func(t *qbt.Torrent) string { return t.ContentPath },
		"created_by":         func(t *qbt.Torrent) string { return t.CreatedBy },
		"download_path":      func(t *qbt.Torrent) string { return t.DownloadPath },
		"hash":               func(t *qbt.Torrent) string { return t.Hash },
		"infohash_v1":        func(t *qbt.Torrent) string { return t.InfohashV1 },
		"infohash_v2":        func(t *qbt.Torrent) string { return t.InfohashV2 },
		"magnet_uri":         func(t *qbt.Torrent) string { return t.MagnetURI },
		"save_path":          func(t *qbt.Torrent) string { return t.SavePath },
		"share_limit_action": func(t *qbt.Torrent) string { return t.ShareLimitAction },
		"share_limits_mode":  func(t *qbt.Torrent) string { return t.ShareLimitsMode },
		"tags":               func(t *qbt.Torrent) string { return t.Tags },
	}
)

var torrentSortFields = func() map[string]int {
	typ := reflect.TypeFor[qbt.Torrent]()
	fields := make(map[string]int, typ.NumField())
	for i := range typ.NumField() {
		field := typ.Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		if k := field.Type.Kind(); k == reflect.Int64 || k == reflect.Float64 || k == reflect.Bool || k == reflect.String {
			fields[name] = i
		}
	}
	return fields
}()

func torrentFieldOrder(rows []*qbt.Torrent, column string, desc, hidesHash bool, tie func(a, b int) int, partial bool) func(a, b int) int {
	if getter, ok := torrentInt64Getters[column]; ok {
		if partial {
			return directFieldOrder(rows, desc, hidesHash, tie, getter)
		}
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int64 { return getter(rows[i]) })
	}
	if getter, ok := torrentFloat64Getters[column]; ok {
		if partial {
			return directFieldOrder(rows, desc, hidesHash, tie, getter)
		}
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) float64 { return getter(rows[i]) })
	}
	if getter, ok := torrentBoolGetters[column]; ok {
		if partial {
			return directBoolOrder(rows, desc, hidesHash, tie, getter)
		}
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int {
			if getter(rows[i]) {
				return 1
			}
			return 0
		})
	}
	if getter, ok := torrentStringGetters[column]; ok {
		if partial {
			return directFieldOrder(rows, desc, hidesHash, tie, getter)
		}
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) string { return getter(rows[i]) })
	}

	index, ok := torrentSortFields[column]
	if !ok {
		if partial {
			return directFieldOrder(rows, desc, hidesHash, tie, func(t *qbt.Torrent) string { return t.Name })
		}
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) string { return rows[i].Name })
	}
	field := func(i int) reflect.Value { return reflect.ValueOf(rows[i]).Elem().Field(index) }
	switch reflect.TypeFor[qbt.Torrent]().Field(index).Type.Kind() {
	case reflect.String:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) string { return field(i).String() })
	case reflect.Float64:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) float64 { return field(i).Float() })
	case reflect.Bool:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int {
			if field(i).Bool() {
				return 1
			}
			return 0
		})
	default:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int64 { return field(i).Int() })
	}
}

func directFieldOrder[K cmp.Ordered](rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, get func(*qbt.Torrent) K) func(a, b int) int {
	return func(a, b int) int {
		result := cmp.Compare(get(rows[a]), get(rows[b]))
		if result == 0 && !hidesHash {
			result = strings.Compare(rows[a].Hash, rows[b].Hash)
		}
		if result == 0 {
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
}

func directBoolOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, get func(*qbt.Torrent) bool) func(a, b int) int {
	return func(a, b int) int {
		ba, bb := get(rows[a]), get(rows[b])
		result := 0
		if ba != bb {
			if ba {
				result = 1
			} else {
				result = -1
			}
		}
		if result == 0 && !hidesHash {
			result = strings.Compare(rows[a].Hash, rows[b].Hash)
		}
		if result == 0 {
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
}

func fieldOrder[K cmp.Ordered](rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, key func(int) K) func(a, b int) int {
	keys := make([]K, len(rows))
	for i := range keys {
		keys[i] = key(i)
	}
	return func(a, b int) int {
		result := cmp.Compare(keys[a], keys[b])
		if result == 0 && !hidesHash {
			result = strings.Compare(rows[a].Hash, rows[b].Hash)
		}
		if result == 0 {
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
}
