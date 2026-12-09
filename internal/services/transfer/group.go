// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	matchSharedPath = "content_path"
	matchHardlink   = "hardlink"
)

type CrossSeeder interface {
	CrossSeed(ctx context.Context, req *crossseed.CrossSeedRequest) (*crossseed.CrossSeedResponse, error)
}

type RouteReader interface {
	Get(ctx context.Context, sourceInstanceID int) (*models.CrossSeedRoute, error)
}

var errFindGroup = errors.New("find the torrents that share the files")

type memberReader func(ctx context.Context, hash infohash.Hash, name string) (*source, error)

func (s *Service) readMember(read map[infohash.Hash]*source, instanceID int) memberReader {
	return func(ctx context.Context, hash infohash.Hash, name string) (*source, error) {
		member, err := s.sourceOf(ctx, read, instanceID, hash)
		if err != nil || member == nil {
			return nil, err
		}
		if err := member.movable(); err != nil {
			return nil, refuse("%s shares the files of this torrent: %w", name, err)
		}
		return member, nil
	}
}

func (s *Service) groupOf(ctx context.Context, groups GroupFinder, instanceID int, first *source, way Way, allowed Allowed,
	read memberReader) (group []*source, stay, left, atPath []infohash.Hash, err error) {
	group = []*source{first}
	seen := map[infohash.Hash]bool{first.hash: true}
	for frontier := []string{first.hash.String()}; len(frontier) > 0; {
		res, err := groups.FindSourceMatches(ctx, instanceID, frontier)
		if err != nil {
			return nil, nil, nil, nil, fmt.Errorf("%w: %w", errFindGroup, err)
		}
		frontier = nil
		for _, m := range res.Matches {
			hash, _ := infohash.Parse(m.Hash)
			if hash.IsZero() || seen[hash] || (m.MatchType != matchSharedPath && m.MatchType != matchHardlink) {
				continue
			}
			seen[hash] = true
			if m.MatchType == matchHardlink && way == WayBitTorrent {
				stay = append(stay, hash)
				continue
			}
			if !allowed.takes(hash) {
				left = append(left, hash)
				if m.MatchType == matchSharedPath {
					atPath = append(atPath, hash)
				}
				continue
			}
			member, err := read(ctx, hash, m.Name)
			if err != nil {
				return nil, nil, nil, nil, err
			}
			if member == nil {
				continue
			}
			group = append(group, member)
			frontier = append(frontier, hash.String())
		}
	}
	return group, stay, left, atPath, nil
}

func stayLine(stay int, from, target *models.Instance) string {
	who, keeps, them := strconv.Itoa(stay)+" cross-seeds stay", "They keep their", "them"
	if stay == 1 {
		who, keeps, them = "1 cross-seed stays", "It keeps its", "it"
	}
	if models.FilesystemAccessMode(target) == models.FilesystemModeNone {
		return fmt.Sprintf("%s on %s. %s own files through hardlinks, and qui cannot make hardlinks on %s without file access. "+
			"To move %s too, give qui file access to %s, on qui's own disk or over SSH, or cross-seed again on %s.",
			who, from.Name, keeps, target.Name, them, target.Name, target.Name)
	}
	return fmt.Sprintf("%s on %s. %s own files through hardlinks, and a Transfer torrent cannot make hardlinks. "+
		`To move %s too, select the way "Auto" or "Copy through qui".`, who, from.Name, keeps, them)
}

func (s *Service) groupsOf(req Request) GroupFinder {
	if req.groups != nil {
		return req.groups
	}
	return s.deps.Groups
}

func (s *Service) batchGroups() GroupFinder {
	if keeper, ok := s.deps.Groups.(indexKeeper); ok {
		return keeper.KeepSourceMatchIndex()
	}
	return s.deps.Groups
}

func (s *Service) groupToTake(ctx context.Context, req Request, instanceID int, picked infohash.Hash, first *source, way Way) (group []*source, stay, left, atPath []infohash.Hash, err error) {
	group, stay, left, atPath, err = s.groupOf(ctx, s.groupsOf(req), instanceID, first, way, req.allowedFor(picked), s.readMember(req.read, instanceID))
	if err != nil {
		return nil, nil, nil, nil, err
	}
	heldByOther := s.heldByOther(&req)
	if req.replanning != 0 {
		return group, stay, slices.DeleteFunc(left, heldByOther), slices.DeleteFunc(atPath, heldByOther), nil
	}
	if slices.ContainsFunc(left, heldByOther) {
		return nil, nil, nil, nil, fmt.Errorf("%w: another Transfer moves a cross-seed that reads the same files", ErrClaimed)
	}
	return group, stay, left, atPath, nil
}

func (s *Service) heldByOther(req *Request) func(infohash.Hash) bool {
	return func(hash infohash.Hash) bool {
		holder, held := s.deps.Store.claimant(req.SourceInstanceID, hash)
		return held && holder != req.replanning
	}
}

func keptChoices(choices Choices, group []*source) *Choices {
	if choices.LeaveCrossSeeds {
		choices.Allowed = Only(hashesOf(group)...)
	}
	return &choices
}

func (s *Service) stayLog(stay, left, leftAtPath int, source, target *models.Instance) []LogLine {
	var logged []LogLine
	if stay > 0 {
		logged = append(logged, LogLine{At: s.deps.Now(), Message: stayLine(stay, source, target)})
	}
	if linked := left - leftAtPath; linked > 0 {
		logged = append(logged, LogLine{At: s.deps.Now(), Message: leftLine(linked, source, "It keeps its own files through hardlinks.",
			"They keep their own files through hardlinks.")})
	}
	if leftAtPath > 0 {
		logged = append(logged, LogLine{At: s.deps.Now(), Message: leftLine(leftAtPath, source,
			"It reads these files at the same path, so the files stay on "+source.Name+", and qui does not remove them when the cross-seed leaves. "+
				"A cross-seed on hardlinks or reflinks avoids this.",
			"They read these files at the same path, so the files stay on "+source.Name+", and qui does not remove them when the cross-seeds leave. "+
				"Cross-seeds on hardlinks or reflinks avoid this.")})
	}
	return logged
}

func leftLine(left int, from *models.Instance, one, many string) string {
	if left == 1 {
		return fmt.Sprintf(`1 cross-seed stays on %s, because "Move its cross-seeds too" is off. %s`, from.Name, one)
	}
	return fmt.Sprintf(`%d cross-seeds stay on %s, because "Move its cross-seeds too" is off. %s`, left, from.Name, many)
}

func (s *Service) members(ctx context.Context, from, target *models.Instance, group []*source, checked infohash.Hash, placement Placement,
	req PlacementRequest, folderOf func(category string) string) ([]Member, error) {
	backend, err := s.deps.Files.GetBackend(ctx, from.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", from.Name, err)
	}
	targetFiles, err := s.deps.Files.GetBackend(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", target.Name, err)
	}
	d, td := pathsOf(from, backend, group[0].torrent.SavePath), pathsOf(target, targetFiles, placement.SavePath)
	saves := make([]string, len(group))
	for i, src := range group {
		saves[i] = src.torrent.SavePath
	}
	top := topFolder(d, saves)

	var crossSeed *models.Instance
	if len(group) > 1 && sameFiles(d, group) {
		if crossSeed, err = s.crossSeedInstance(ctx, target.ID); err != nil {
			return nil, err
		}
	}
	representative := slices.MinFunc(group, func(a, b *source) int {
		return qbittorrent.CompareRepresentative(from.ID, &a.torrent, from.ID, &b.torrent)
	})

	members := make([]Member, 0, len(group))
	for _, src := range group {
		rel, err := d.Rel(top, d.Clean(src.torrent.SavePath))
		if err != nil {
			return nil, fmt.Errorf("place %s: %w", src.torrent.Name, err)
		}
		m := Member{
			Hash:             src.hash,
			Name:             src.torrent.Name,
			SourceSavePath:   src.torrent.SavePath,
			TargetInstanceID: target.ID,
			Placement:        placement,
		}
		m.Placement.SavePath = td.Join(placement.SavePath, td.FromSlash(d.ToSlash(rel)))
		m.Placement.Category, m.Placement.Tags = req.categoryAndTagsOf(&src.torrent)
		lands := target
		if crossSeed != nil && src != representative {
			lands = crossSeed
			m.TargetInstanceID = crossSeed.ID
			m.Placement.Endpoint = fsops.EndpointOf(crossSeed)
			m.Placement.Category, m.Placement.Tags, m.Placement.AutoTMM = "", nil, false
		}
		if leavesFolder(m.Placement.Category) {
			return nil, refuse("%s", categoryLeaves(m.Placement.Category, m.Name, target))
		}
		if src.hash != checked || lands != target {
			if onTarget, err := s.has(ctx, lands.ID, m.Hash); err != nil {
				return nil, err
			} else if onTarget {
				return nil, refuse("Already on the target: %s has %s, which shares the files of this torrent.", lands.Name, m.Name)
			}
		}
		members = append(members, m)
	}
	if slices.ContainsFunc(members, func(m Member) bool {
		return m.TargetInstanceID == target.ID && (m.Placement.SavePath != placement.SavePath ||
			folderOf != nil && td.Clean(folderOf(m.Placement.Category)) != m.Placement.SavePath)
	}) {
		for i := range members {
			members[i].Placement.AutoTMM = false
		}
	}
	return members, nil
}

func oldestFirst(group []*source) []*source {
	oldest := slices.Index(group, slices.MinFunc(group, func(a, b *source) int {
		return qbittorrent.CompareRepresentative(0, &a.torrent, 0, &b.torrent)
	}))
	return slices.Concat(group[oldest:oldest+1], group[:oldest], group[oldest+1:])
}

func categoryLeaves(category, name string, target *models.Instance) string {
	return fmt.Sprintf("The category %q of %s has a folder named . or .., which can lead out of the save folder of %s.", category, name, target.Name)
}

func (s *Service) crossSeedInstance(ctx context.Context, targetID int) (*models.Instance, error) {
	if s.deps.Routes == nil || s.deps.CrossSeeds == nil {
		return nil, nil
	}
	route, err := s.deps.Routes.Get(ctx, targetID)
	if err != nil {
		return nil, fmt.Errorf("read the cross-seed route of instance %d: %w", targetID, err)
	}
	if route == nil {
		return nil, nil
	}
	return s.instance(ctx, route.CrossSeedInstanceID)
}

func sameFiles(d fsops.PathDialect, group []*source) bool {
	filesOf := func(src *source) []string {
		save := d.Clean(src.torrent.SavePath)
		out := make([]string, 0, len(src.files))
		for _, f := range src.files {
			out = append(out, d.Join(save, d.FromSlash(f.Name)))
		}
		slices.Sort(out)
		return out
	}
	first := filesOf(group[0])
	for _, src := range group[1:] {
		if !slices.Equal(first, filesOf(src)) {
			return false
		}
	}
	return true
}

func topFolder(d fsops.PathDialect, dirs []string) string {
	top := d.Clean(dirs[0])
	for _, dir := range dirs[1:] {
		dir = d.Clean(dir)
		for !within(d, top, dir) {
			parent := d.Dir(top)
			if parent == top {
				break
			}
			top = parent
		}
	}
	return top
}

func within(d fsops.PathDialect, dir, p string) bool {
	rel, err := d.Rel(dir, p)
	if err != nil {
		return false
	}
	rel = d.ToSlash(rel)
	return rel != ".." && !strings.HasPrefix(rel, "../")
}
