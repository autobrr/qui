// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/pkg/infohash"
)

type Request struct {
	SourceInstanceID int
	Hash             string
	TargetInstanceID int
	Choices
	Options   Options
	StartedBy StartedBy
	RuleID    *int

	groups     GroupFinder
	replanning int64
	read       map[infohash.Hash]*source
}

type RefusalError struct {
	Reason string
	err    error
}

func (r *RefusalError) Error() string { return r.Reason }

func (r *RefusalError) Unwrap() error { return r.err }

var (
	ErrMoving     = errors.New("qBittorrent is moving this torrent")
	errIncomplete = errors.New("the torrent is not complete")
)

func refuse(format string, args ...any) error {
	err := fmt.Errorf(format, args...)
	return &RefusalError{Reason: err.Error(), err: errors.Unwrap(err)}
}

const (
	reasonSameInstance = "The Transfer source and the Transfer target are the same instance."
	reasonV2           = "v2 and hybrid torrents are unsupported"
	reasonSkipped      = "Torrents with skipped files are unsupported"
)

type planned struct {
	record     *Record
	group      []*source
	stay       []infohash.Hash
	left       []infohash.Hash
	leftAtPath int
	versions   []infohash.Hash
	linked     func(context.Context) int
}

func (p *planned) held() []infohash.Hash {
	var held []infohash.Hash
	for _, src := range p.group {
		for _, raw := range [...]string{src.torrent.Hash, src.torrent.InfohashV1, src.torrent.InfohashV2} {
			if hash, err := infohash.Parse(raw); err == nil {
				held = append(held, hash)
			}
		}
	}
	held = append(held, p.stay...)
	held = append(held, p.left...)
	return append(held, p.versions...)
}

func (s *Service) endpoints(ctx context.Context, req Request) (source, target *models.Instance, way Way, err error) {
	if source, err = s.instance(ctx, req.SourceInstanceID); err != nil {
		return nil, nil, "", err
	}
	if target, err = s.instance(ctx, req.TargetInstanceID); err != nil {
		return nil, nil, "", err
	}
	for _, inst := range []*models.Instance{source, target} {
		if err := s.supported(ctx, inst); err != nil {
			return nil, nil, "", err
		}
	}
	if way, err = checkWay(source, target, req.Options.ForcedWay); err != nil {
		return nil, nil, "", err
	}
	return source, target, way, nil
}

func (s *Service) check(ctx context.Context, req Request) (*planned, error) {
	if strings.TrimSpace(req.Hash) == "" {
		return nil, refuse("Name the torrent to transfer.")
	}
	hash, _ := infohash.Parse(req.Hash)
	if req.SourceInstanceID == req.TargetInstanceID {
		return nil, refuse(reasonSameInstance)
	}
	if err := s.waitsForUser(ctx, req, hash); err != nil {
		return nil, err
	}
	source, target, way, err := s.endpoints(ctx, req)
	if err != nil {
		return nil, err
	}
	if s.deps.Store.HelperKind(source.ID, hash) != "" {
		return nil, refuse("qui added this torrent for a Transfer or a Share.")
	}

	src, err := s.sourceOf(ctx, req.read, source.ID, hash)
	if err != nil {
		return nil, err
	}
	if src == nil {
		return nil, refuse("%s has no torrent %s.", source.Name, cmp.Or(hash.String(), strings.TrimSpace(req.Hash)))
	}
	if err := src.movable(); err != nil {
		return nil, err
	}
	if onTarget, err := s.has(ctx, target.ID, hash); err != nil {
		return nil, err
	} else if onTarget {
		return nil, refuse("Already on the target: %s has this torrent.", target.Name)
	}
	group, stay, left, atPath, err := s.groupToTake(ctx, req, source.ID, hash, src, way)
	if err != nil {
		return nil, err
	}
	versions, err := s.ruleChecks(ctx, req, source, src, stay, hashesOf(group)[1:])
	if err != nil {
		return nil, err
	}

	targetFiles, err := s.deps.Files.GetBackend(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", target.Name, err)
	}
	placement, folderOf, err := s.groupFolder(ctx, req.Placement, target, targetFiles, group, src)
	if err != nil {
		return nil, err
	}
	members, err := s.members(ctx, source, target, group, placement, req.Placement, folderOf)
	if err != nil {
		return nil, err
	}
	if way == WayLocal && s.seesSameFiles(ctx, source, target, targetFiles, group, members) {
		way = WayNone
	}

	options := req.Options
	if options.After == "" {
		options.After = AfterRemoveWithFiles
	}
	if !slices.Contains(Afters, options.After) {
		return nil, refuse("Unknown choice for after the transfer: %q.", options.After)
	}
	options.Choices = keptChoices(req.Choices, group)
	leftAtPath := len(atPath)
	for _, hash := range slices.Concat(stay, left) {
		if !slices.Contains(atPath, hash) {
			options.LeavesLinked = append(options.LeavesLinked, hash.String())
		}
	}
	var linked func(context.Context) int
	options.LeftEntry, linked = s.leftLinksOf(source.ID, target, way, targetFiles, group, members)
	leaveFilesToSource(members, way, options.After, len(stay)+len(left) > 0)
	startedBy := req.StartedBy
	if startedBy == "" {
		startedBy = StartedByUser
	}
	return &planned{stay: stay, left: left, leftAtPath: leftAtPath, versions: versions, group: group, linked: linked, record: &Record{
		Kind:             KindTransfer,
		Way:              way,
		State:            StateWaiting,
		StartedBy:        startedBy,
		RuleID:           req.RuleID,
		SourceInstanceID: source.ID,
		TargetInstanceID: target.ID,
		SourceEndpoint:   fsops.EndpointOf(source),
		TargetEndpoint:   fsops.EndpointOf(target),
		Options:          options,
		Steps:            []Step{{Name: "start", At: s.deps.Now()}},
		Log:              s.stayLog(len(stay), len(left), leftAtPath, source, target),
		Members:          members,
		Size:             src.torrent.Size,
	}}, nil
}

func (s *Service) leftLinksOf(sourceID int, target *models.Instance, way Way, targetFiles fsops.Backend, group []*source,
	members []Member) (bool, func(context.Context) int) {
	none := func(context.Context) int { return 0 }
	if !slices.ContainsFunc(group, func(src *source) bool {
		return slices.ContainsFunc(s.deps.Store.LeftCrossSeeds(sourceID, src.hash), func(e LeftCrossSeed) bool { return e.TargetInstanceID == target.ID })
	}) {
		return false, none
	}
	if way != WayLocal && way != WaySFTP {
		return true, none
	}
	return true, func(ctx context.Context) int {
		land := map[string]bool{}
		for i, src := range group {
			links, _ := s.linksFor(ctx, sourceID, src.hash, target, targetFiles.Paths(), src.files)
			linksLand(ctx, targetFiles, members[i].Placement.SavePath, links, land)
		}
		return len(land)
	}
}

func (s *Service) groupFolder(ctx context.Context, req PlacementRequest, target *models.Instance, targetFiles fsops.Backend, group []*source,
	picked *source) (placement Placement, folderOf func(category string) string, err error) {
	placement = Placement{SavePath: req.SavePath.Value()}
	placement.SavePathOfTarget = placement.SavePath == "" && !req.SavePath.IsFromSource()
	switch {
	case req.SavePath.IsFromSource():
		if placement.SavePath, err = folderOfGroup(pathsOf(target, targetFiles, picked.torrent.SavePath), group, target); err != nil {
			return Placement{}, nil, err
		}
	case placement.SavePathOfTarget:
		if folderOf, placement.SavePath, placement.AutoTMM, err = s.categoryFolders(ctx, target, targetFiles, req, group, picked); err != nil {
			return Placement{}, nil, err
		}
	}
	td := pathsOf(target, targetFiles, placement.SavePath)
	if !td.IsAbs(placement.SavePath) {
		return Placement{}, nil, refuse("The save path %q on %s is not an absolute path.", placement.SavePath, target.Name)
	}
	placement.SavePath = td.Clean(placement.SavePath)
	return placement, folderOf, nil
}

func leaveFilesToSource(members []Member, way Way, after After, othersStay bool) {
	switch after {
	case AfterKeepSeeding, AfterKeepStopped:
	case AfterRemoveWithFiles, AfterKeepFiles:
		if !othersStay {
			return
		}
	}
	if way != WayNone {
		return
	}
	for i := range members {
		members[i].Placement.AutoTMM = false
	}
}

func hashesOf(group []*source) []infohash.Hash {
	hashes := make([]infohash.Hash, len(group))
	for i, src := range group {
		hashes[i] = src.hash
	}
	return hashes
}

func (s *Service) ruleChecks(ctx context.Context, req Request, source *models.Instance, first *source, stay, others []infohash.Hash) (versions []infohash.Hash, err error) {
	if req.StartedBy != StartedByRule {
		return nil, nil
	}
	if versions, err = s.versionsOf(ctx, source, first, stay); err != nil {
		return nil, err
	}
	if err := s.alreadyPasses(ctx, req, versions); err != nil {
		return nil, err
	}
	return versions, s.waitsForUser(ctx, req, others...)
}

func (s *Service) alreadyPasses(ctx context.Context, req Request, versions []infohash.Hash) error {
	if len(versions) == 0 {
		return nil
	}
	if slices.ContainsFunc(versions, s.heldByOther(&req)) {
		return ErrStays
	}
	_, onTarget, err := s.deps.Sync.HasTorrentByAnyHash(ctx, req.TargetInstanceID, versions)
	if err != nil {
		return fmt.Errorf("read the torrents of instance %d: %w", req.TargetInstanceID, err)
	}
	if onTarget {
		return ErrStays
	}
	return nil
}

func (s *Service) waitsForUser(ctx context.Context, req Request, hashes ...infohash.Hash) error {
	if req.StartedBy != StartedByRule {
		return nil
	}
	for _, hash := range hashes {
		waits, err := s.deps.Store.WaitsForUser(ctx, req.SourceInstanceID, hash)
		if err != nil {
			return err
		}
		if waits {
			return ErrWaitsForUser
		}
	}
	return nil
}

func (s *Service) instance(ctx context.Context, id int) (*models.Instance, error) {
	inst, err := s.deps.Instances.Get(ctx, id)
	if err != nil || inst == nil {
		return nil, refuse("Instance %d does not exist.", id)
	}
	return inst, nil
}

func (s *Service) supported(ctx context.Context, inst *models.Instance) error {
	client, err := s.deps.Sync.GetClient(ctx, inst.ID)
	if err != nil {
		return refuse("qui cannot reach qBittorrent on %s: %v", inst.Name, err)
	}
	if !client.Supports(qbittorrent.CapTransferAndShare) {
		return refuse("Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on %s.", inst.Name)
	}
	return nil
}

func checkWay(source, target *models.Instance, forced Way) (Way, error) {
	from, to := models.FilesystemAccessMode(source), models.FilesystemAccessMode(target)
	switch forced {
	case "":
		switch {
		case from == models.FilesystemModeNone || to == models.FilesystemModeNone:
			return WayBitTorrent, nil
		case from == models.FilesystemModeLocal && to == models.FilesystemModeLocal:
			return WayLocal, nil
		case from == models.FilesystemModeLocal || to == models.FilesystemModeLocal:
			return WaySFTP, nil
		}
		return WayBitTorrent, nil
	case WaySFTP:
		for _, inst := range []*models.Instance{source, target} {
			if models.FilesystemAccessMode(inst) == models.FilesystemModeNone {
				return "", refuse("A copy through qui needs file access to %s, on qui's own disk or over SSH.", inst.Name)
			}
		}
		if from == models.FilesystemModeLocal && to == models.FilesystemModeLocal {
			return WayLocal, nil
		}
		return WaySFTP, nil
	case WayBitTorrent:
		return WayBitTorrent, nil
	case WayLocal, WayNone:
	}
	return "", refuse("Unknown way: %q.", forced)
}

func (s *Service) categoryFolders(ctx context.Context, target *models.Instance, files fsops.Backend, req PlacementRequest, group []*source,
	picked *source) (folderOf func(category string) string, savePath string, automatic bool, err error) {
	category, _ := req.categoryAndTagsOf(&picked.torrent)
	if leavesFolder(category) {
		return nil, "", false, refuse("%s", categoryLeaves(category, picked.torrent.Name, target))
	}
	prefs, err := s.deps.Sync.GetAppPreferences(ctx, target.ID)
	if err != nil {
		return nil, "", false, fmt.Errorf("read the default save path of %s: %w", target.Name, err)
	}
	if !slices.ContainsFunc(group, func(src *source) bool {
		category, _ := req.categoryAndTagsOf(&src.torrent)
		return category != ""
	}) {
		return func(string) string { return prefs.SavePath }, prefs.SavePath, prefs.AutoTmmEnabled, nil
	}
	folders, err := s.deps.Sync.CategorySaveFolders(ctx, pathsOf(target, files, prefs.SavePath), target.ID, &prefs)
	if err != nil {
		return nil, "", false, fmt.Errorf("read the save paths of the categories on %s: %w", target.Name, err)
	}
	folderOf = func(category string) string {
		if category == "" {
			return prefs.SavePath
		}
		return folders(category)
	}
	return folderOf, folderOf(category), prefs.AutoTmmEnabled, nil
}

func folderOfGroup(td fsops.PathDialect, group []*source, target *models.Instance) (string, error) {
	saves := make([]string, len(group))
	for i, src := range group {
		if !td.IsAbs(src.torrent.SavePath) {
			return "", refuse("The save path %q on %s is not an absolute path.", src.torrent.SavePath, target.Name)
		}
		saves[i] = td.Clean(src.torrent.SavePath)
	}
	top := topFolder(td, saves)
	if td.Dir(top) == top && slices.ContainsFunc(saves, func(save string) bool { return save != top }) {
		i := slices.IndexFunc(saves, func(save string) bool { return save != saves[0] })
		return "", refuse("%s and %s share files, but their save paths %q and %q have no common folder below the root of the filesystem. "+
			`Give a save path, or turn off "Move its cross-seeds too" to leave the cross-seeds on the source.`,
			group[0].torrent.Name, group[i].torrent.Name, saves[0], saves[i])
	}
	return top, nil
}

func pathsOf(inst *models.Instance, files fsops.Backend, savePath string) fsops.PathDialect {
	if models.FilesystemAccessMode(inst) == models.FilesystemModeNone {
		return fsops.ClientPaths(savePath)
	}
	return files.Paths()
}

func (s *Service) seesSameFiles(ctx context.Context, source, target *models.Instance, targetFiles fsops.Backend, group []*source, members []Member) bool {
	srcFiles, err := s.deps.Files.GetBackend(ctx, source.ID)
	if err != nil {
		return false
	}
	d, td := srcFiles.Paths(), targetFiles.Paths()
	for i, src := range group {
		for _, f := range src.files {
			a, err := srcFiles.Lstat(ctx, d.Join(src.torrent.SavePath, d.FromSlash(f.Name)))
			if err != nil {
				return false
			}
			b, err := targetFiles.Lstat(ctx, td.Join(members[i].Placement.SavePath, td.FromSlash(f.Name)))
			if err != nil || fsops.CompareFiles(source, a.FileID, target, b.FileID) != fsops.FilesSame {
				return false
			}
		}
	}
	return true
}

type source struct {
	hash    infohash.Hash
	torrent qbt.Torrent
	files   qbt.TorrentFiles
	export  []byte
	info    *metainfo.Info
}

func (s *Service) sourceOf(ctx context.Context, read map[infohash.Hash]*source, instanceID int, hash infohash.Hash) (*source, error) {
	if src, ok := read[hash]; ok {
		return src, nil
	}
	return s.readSource(ctx, instanceID, hash)
}

func (s *Service) readSource(ctx context.Context, instanceID int, hash infohash.Hash) (*source, error) {
	torrent, err := s.torrent(ctx, instanceID, hash)
	if err != nil || torrent == nil {
		return nil, err
	}
	files, err := s.deps.Sync.GetTorrentFiles(ctx, instanceID, hash.String(), qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	if err != nil {
		return nil, fmt.Errorf("read the files of the torrent: %w", err)
	}
	if files == nil {
		return nil, nil
	}
	export, _, _, err := s.deps.Sync.ExportTorrent(ctx, instanceID, hash.String())
	if err != nil {
		return nil, fmt.Errorf("export the torrent: %w", err)
	}
	mi, err := metainfo.Load(bytes.NewReader(export))
	if err != nil {
		return nil, fmt.Errorf("decode the exported torrent: %w", err)
	}
	info, err := mi.UnmarshalInfo()
	if err != nil {
		return nil, fmt.Errorf("decode the exported torrent: %w", err)
	}
	id, _ := infohash.Parse(torrent.Hash)
	return &source{hash: id, torrent: *torrent, files: *files, export: export, info: &info}, nil
}

func (src *source) movable() error {
	if src.torrent.State == qbt.TorrentStateMoving {
		return &RefusalError{Reason: fmt.Sprintf("qBittorrent is moving %s. A Transfer can start once the move ends.", src.torrent.Name),
			err: ErrMoving}
	}
	if src.torrent.InfohashV2 != "" || src.info.HasV2() {
		return refuse(reasonV2)
	}
	if slices.ContainsFunc(src.files, func(f qbt.TorrentFile) bool { return f.Priority == 0 }) {
		return refuse(reasonSkipped)
	}
	if src.torrent.Progress < 1 || slices.ContainsFunc(src.files, func(f qbt.TorrentFile) bool { return f.Progress < 1 }) {
		return &RefusalError{Reason: fmt.Sprintf("Only complete torrents can move, and %s is not complete.", src.torrent.Name), err: errIncomplete}
	}
	plan, err := planFiles(src.info, src.files)
	if err != nil {
		return refuse("The files of %s do not match its .torrent: %v", src.torrent.Name, err)
	}
	if name := takenName(src.info, plan); name != "" {
		return refuse("%s has the original name of another file of %s. Rename the files on the source so that no file "+
			"takes the original name of another.", name, src.torrent.Name)
	}
	return nil
}

func (s *Service) torrent(ctx context.Context, instanceID int, hash infohash.Hash) (*qbt.Torrent, error) {
	return s.read(ctx, instanceID, hash, true)
}

func (s *Service) read(ctx context.Context, instanceID int, hash infohash.Hash, fresh bool) (*qbt.Torrent, error) {
	filter := qbittorrent.TorrentRefFilter{Hashes: []infohash.Hash{hash}}
	var torrents []*qbt.Torrent
	var err error
	if fresh {
		torrents, err = s.deps.Sync.GetTorrentRefsFresh(ctx, instanceID, filter)
	} else {
		torrents, err = s.deps.Sync.GetTorrentRefsWithin(ctx, instanceID, filter, s.deps.Config.SnapshotAge)
	}
	if err != nil {
		return nil, fmt.Errorf("read the torrents of instance %d: %w", instanceID, err)
	}
	if len(torrents) == 0 {
		return nil, nil
	}
	t := *torrents[0]
	return &t, nil
}

func (s *Service) has(ctx context.Context, instanceID int, hash infohash.Hash) (bool, error) {
	torrent, err := s.torrent(ctx, instanceID, hash)
	return torrent != nil, err
}

func (s *Service) othersRead(ctx context.Context, fresh qbittorrent.FreshSnapshot, hashes []string) ([]crossseed.LocalMatch, error) {
	if err := s.deps.Sync.RequireSnapshotAsNewAs(ctx, fresh); err != nil {
		return nil, err
	}
	res, err := s.deps.Groups.FindDeleteMatches(ctx, map[int][]string{fresh.InstanceID(): hashes})
	if err != nil {
		return nil, err
	}
	if len(res.Unchecked) > 0 {
		return nil, fmt.Errorf("qui cannot check the torrents of %s: %s", res.Unchecked[0].InstanceName, res.Unchecked[0].Reason)
	}
	return res.Matches, nil
}
