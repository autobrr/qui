// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

type RestoreOptions struct {
	DryRun             bool
	StartPaused        bool
	SkipHashCheck      bool
	AutoResumeVerified bool
	ExcludeHashes      []string
}

type RestoreError struct {
	Operation string `json:"operation"`
	Target    string `json:"target"`
	Message   string `json:"message"`
}

type RestoreApplied struct {
	Categories CategoryApplied `json:"categories"`
	Tags       TagApplied      `json:"tags"`
	Torrents   TorrentApplied  `json:"torrents"`
}

type CategoryApplied struct {
	Created []string `json:"created,omitempty"`
	Updated []string `json:"updated,omitempty"`
	Deleted []string `json:"deleted,omitempty"`
}

type TagApplied struct {
	Created []string `json:"created,omitempty"`
	Deleted []string `json:"deleted,omitempty"`
}

type TorrentApplied struct {
	Added   []string `json:"added,omitempty"`
	Updated []string `json:"updated,omitempty"`
	Deleted []string `json:"deleted,omitempty"`
}

type RestoreResult struct {
	Mode       RestoreMode    `json:"mode"`
	RunID      int64          `json:"runId"`
	InstanceID int            `json:"instanceId"`
	DryRun     bool           `json:"dryRun"`
	Plan       *RestorePlan   `json:"plan"`
	Applied    RestoreApplied `json:"applied"`
	Warnings   []string       `json:"warnings,omitempty"`
	Errors     []RestoreError `json:"errors,omitempty"`
}

func (s *Service) ExecuteRestore(ctx context.Context, instanceID int, runID int64, mode RestoreMode, opts RestoreOptions) (*RestoreResult, error) {
	var tracker *restoreTracker
	if !opts.DryRun {
		var err error
		if tracker, err = s.trackRestore(instanceID, runID); err != nil {
			return nil, err
		}
		defer tracker.stop()
	}

	var planOpts *RestorePlanOptions
	if len(opts.ExcludeHashes) > 0 {
		planOpts = &RestorePlanOptions{ExcludeHashes: opts.ExcludeHashes}
	}

	plan, err := s.PlanRestoreDiff(ctx, runID, mode, planOpts)
	if err != nil {
		return nil, err
	}

	result := &RestoreResult{
		Mode:       plan.Mode,
		RunID:      plan.RunID,
		InstanceID: plan.InstanceID,
		DryRun:     opts.DryRun,
		Plan:       plan,
	}

	if opts.DryRun {
		return result, nil
	}

	if s.reader == nil || s.categoryWriter == nil || s.tagWriter == nil || s.torrentWriter == nil {
		return result, errors.New("sync manager unavailable")
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	result.Applied = RestoreApplied{}
	tracker.planned(len(plan.Torrents.Add) + len(plan.Torrents.Update) + len(plan.Torrents.Delete))

	if err := s.applyCategoryPlan(ctx, plan, &result.Applied, &result.Errors); err != nil {
		return result, err
	}

	tracker.enter(RestoreStageTags)
	if err := s.applyTagPlan(ctx, plan, &result.Applied, &result.Errors); err != nil {
		return result, err
	}

	excludeSet := buildHashSet(opts.ExcludeHashes)

	tracker.enter(RestoreStageTorrents)
	warnings, err := s.applyTorrentPlan(ctx, plan, &result.Applied, &result.Errors, excludeSet, opts, tracker)
	if len(warnings) > 0 {
		result.Warnings = append(result.Warnings, warnings...)
	}
	if err != nil {
		return result, err
	}

	return result, nil
}

func (s *Service) applyCategoryPlan(ctx context.Context, plan *RestorePlan, applied *RestoreApplied, errs *[]RestoreError) error {
	instanceID := plan.InstanceID

	for _, spec := range plan.Categories.Create {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := s.categoryWriter.CreateCategory(ctx, instanceID, spec.Name, spec.SavePath); err != nil {
			appendRestoreError(errs, "create_category", spec.Name, err)
			log.Warn().Err(err).Int("instanceID", instanceID).Str("category", spec.Name).Msg("Restore: create category failed")
			continue
		}
		applied.Categories.Created = append(applied.Categories.Created, spec.Name)
	}

	for _, update := range plan.Categories.Update {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := s.categoryWriter.EditCategory(ctx, instanceID, update.Name, update.DesiredPath, restoreActor); err != nil {
			appendRestoreError(errs, "update_category", update.Name, err)
			log.Warn().Err(err).Int("instanceID", instanceID).Str("category", update.Name).Msg("Restore: update category failed")
			continue
		}
		applied.Categories.Updated = append(applied.Categories.Updated, update.Name)
	}

	if len(plan.Categories.Delete) == 0 {
		return nil
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	if err := s.categoryWriter.RemoveCategories(ctx, instanceID, plan.Categories.Delete, restoreActor); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Strs("categories", plan.Categories.Delete).Msg("Restore: batch category removal failed, retry individually")
		for _, name := range plan.Categories.Delete {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := s.categoryWriter.RemoveCategories(ctx, instanceID, []string{name}, restoreActor); err != nil {
				appendRestoreError(errs, "delete_category", name, err)
				continue
			}
			applied.Categories.Deleted = append(applied.Categories.Deleted, name)
		}
	} else {
		applied.Categories.Deleted = append(applied.Categories.Deleted, plan.Categories.Delete...)
	}

	return nil
}

func (s *Service) applyTagPlan(ctx context.Context, plan *RestorePlan, applied *RestoreApplied, errs *[]RestoreError) error {
	if err := s.createPlannedTags(ctx, plan, applied, errs); err != nil {
		return err
	}
	return s.deletePlannedTags(ctx, plan, applied, errs)
}

func (s *Service) createPlannedTags(ctx context.Context, plan *RestorePlan, applied *RestoreApplied, errs *[]RestoreError) error {
	instanceID := plan.InstanceID

	if len(plan.Tags.Create) == 0 {
		return nil
	}

	tags := make([]string, 0, len(plan.Tags.Create))
	for _, spec := range plan.Tags.Create {
		tags = append(tags, spec.Name)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := s.tagWriter.CreateTags(ctx, instanceID, tags); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Strs("tags", tags).Msg("Restore: batch tag creation failed, retry individually")
		for _, tag := range tags {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := s.tagWriter.CreateTags(ctx, instanceID, []string{tag}); err != nil {
				appendRestoreError(errs, "create_tag", tag, err)
				continue
			}
			applied.Tags.Created = append(applied.Tags.Created, tag)
		}
	} else {
		applied.Tags.Created = append(applied.Tags.Created, tags...)
	}

	return nil
}

func (s *Service) deletePlannedTags(ctx context.Context, plan *RestorePlan, applied *RestoreApplied, errs *[]RestoreError) error {
	instanceID := plan.InstanceID

	if len(plan.Tags.Delete) == 0 {
		return nil
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	if err := s.tagWriter.DeleteTags(ctx, instanceID, plan.Tags.Delete); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Strs("tags", plan.Tags.Delete).Msg("Restore: batch tag deletion failed, retry individually")
		for _, tag := range plan.Tags.Delete {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := s.tagWriter.DeleteTags(ctx, instanceID, []string{tag}); err != nil {
				appendRestoreError(errs, "delete_tag", tag, err)
				continue
			}
			applied.Tags.Deleted = append(applied.Tags.Deleted, tag)
		}
	} else {
		applied.Tags.Deleted = append(applied.Tags.Deleted, plan.Tags.Delete...)
	}

	return nil
}

type torrentRestore struct {
	svc             *Service
	plan            *RestorePlan
	applied         *RestoreApplied
	errs            *[]RestoreError
	skip            func(hash string) bool
	opts            RestoreOptions
	tracker         *restoreTracker
	warnings        []string
	pendingResume   []string
	pinnedSavePaths int
}

func (s *Service) applyTorrentPlan(ctx context.Context, plan *RestorePlan, applied *RestoreApplied, errs *[]RestoreError, exclude map[infohash.Hash]struct{}, opts RestoreOptions, tracker *restoreTracker) ([]string, error) {
	r := &torrentRestore{
		svc:     s,
		plan:    plan,
		applied: applied,
		errs:    errs,
		skip:    func(hash string) bool { return shouldSkipTorrent(hash, exclude) },
		opts:    opts,
		tracker: tracker,
	}

	if err := r.addAll(ctx); err != nil {
		return r.warnings, err
	}
	if err := r.updateAll(ctx); err != nil {
		return r.warnings, err
	}

	if len(r.pendingResume) > 0 && s.torrentWriter != nil {
		s.torrentWriter.ResumeWhenComplete(plan.InstanceID, r.pendingResume, qbittorrent.ResumeWhenCompleteOptions{})
	}

	err := r.deleteAll(ctx)
	return r.warnings, err
}

func (r *torrentRestore) addAll(ctx context.Context) error {
	for i := range r.plan.Torrents.Add {
		r.tracker.reached(i)
		if err := ctx.Err(); err != nil {
			return err
		}

		manifest := &r.plan.Torrents.Add[i].Manifest
		if r.skip(manifest.Hash) {
			continue
		}
		r.add(ctx, manifest)
	}

	if r.pinnedSavePaths > 0 {
		r.warnings = append(r.warnings, fmt.Sprintf("%d torrent(s) were placed at their saved path with Auto TMM disabled; ensure those locations exist on this host", r.pinnedSavePaths))
	}
	return nil
}

func (r *torrentRestore) add(ctx context.Context, manifest *ManifestItem) {
	instanceID := r.plan.InstanceID

	blobPath := strings.TrimSpace(manifest.TorrentBlob)
	if blobPath == "" {
		r.warnings = append(r.warnings, fmt.Sprintf("Torrent %s missing cached blob reference", manifest.Hash))
		appendRestoreError(r.errs, "add_torrent", manifest.Hash, errors.New("missing torrent blob"))
		return
	}

	payload, err := r.svc.loadTorrentBlobData(blobPath)
	if err != nil {
		appendRestoreError(r.errs, "add_torrent", manifest.Hash, err)
		log.Warn().Err(err).Int("instanceID", instanceID).Str("hash", manifest.Hash).Msg("Restore: failed to load torrent blob")
		return
	}

	options, pinned := restoreAddOptions(manifest, r.opts)
	if _, err := r.svc.torrentWriter.AddTorrent(ctx, instanceID, payload, options); err != nil {
		appendRestoreError(r.errs, "add_torrent", manifest.Hash, err)
		log.Warn().Err(err).Int("instanceID", instanceID).Str("hash", manifest.Hash).Msg("Restore: add torrent failed")
		return
	}
	if pinned {
		r.pinnedSavePaths++
	}

	r.applied.Torrents.Added = append(r.applied.Torrents.Added, manifest.Hash)

	if r.opts.SkipHashCheck && r.opts.AutoResumeVerified {
		r.pendingResume = append(r.pendingResume, manifest.Hash)
	}
}

func restoreAddOptions(manifest *ManifestItem, opts RestoreOptions) (options map[string]string, pinned bool) {
	options = map[string]string{}
	stopped := "false"
	if opts.StartPaused || opts.SkipHashCheck {
		stopped = "true"
	}
	options["paused"] = stopped
	options["stopped"] = stopped
	if opts.SkipHashCheck {
		options["skip_checking"] = "true"
	}

	categoryManaged := false
	if manifest.Category != nil {
		category := strings.TrimSpace(*manifest.Category)
		if category != "" {
			options["category"] = category
			categoryManaged = true
		}
	}
	if len(manifest.Tags) > 0 {
		options["tags"] = strings.Join(manifest.Tags, ",")
	}

	if savePath := strings.TrimSpace(manifest.SavePath); savePath != "" {
		options["autoTMM"] = "false"
		options["savepath"] = savePath
		pinned = true
	} else if categoryManaged {
		options["autoTMM"] = "true"
	}
	return options, pinned
}

func (r *torrentRestore) updateAll(ctx context.Context) error {
	for i := range r.plan.Torrents.Update {
		r.tracker.reached(len(r.plan.Torrents.Add) + i)
		if err := ctx.Err(); err != nil {
			return err
		}

		update := &r.plan.Torrents.Update[i]
		if r.skip(update.Hash) {
			continue
		}

		supportedApplied := false
		for _, change := range update.Changes {
			if r.applyChange(ctx, update.Hash, change) {
				supportedApplied = true
			}
		}

		if supportedApplied {
			r.applied.Torrents.Updated = append(r.applied.Torrents.Updated, update.Hash)
		}
	}
	return nil
}

func (r *torrentRestore) applyChange(ctx context.Context, hash string, change DiffChange) bool {
	if !change.Supported {
		message := change.Message
		if message == "" {
			message = "manual intervention required"
		}
		r.warnings = append(r.warnings, fmt.Sprintf("%s: %s (%s)", hash, change.Field, message))
		return false
	}

	switch change.Field {
	case "category":
		desired := normalizeCategoryPtr(asString(change.Desired))
		if err := r.svc.torrentWriter.SetCategory(ctx, r.plan.InstanceID, []string{hash}, desired, restoreActor); err != nil {
			appendRestoreError(r.errs, "set_category", hash, err)
			return false
		}
		return true
	case "tags":
		tagPayload := strings.Join(asStringSlice(change.Desired), ",")
		if err := r.svc.torrentWriter.SetTags(ctx, r.plan.InstanceID, []string{hash}, tagPayload); err != nil {
			appendRestoreError(r.errs, "set_tags", hash, err)
			return false
		}
		return true
	default:
		return false
	}
}

func (r *torrentRestore) deleteAll(ctx context.Context) error {
	instanceID := r.plan.InstanceID
	stepsBefore := len(r.plan.Torrents.Add) + len(r.plan.Torrents.Update)

	r.tracker.reached(stepsBefore)
	if len(r.plan.Torrents.Delete) == 0 {
		return nil
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	targets := make([]string, 0, len(r.plan.Torrents.Delete))
	for _, hash := range r.plan.Torrents.Delete {
		if r.skip(hash) {
			continue
		}
		targets = append(targets, hash)
	}

	if len(targets) == 0 {
		return nil
	}

	if err := r.svc.torrentWriter.DeleteTorrents(ctx, instanceID, targets, false, restoreActor); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Strs("hashes", targets).Msg("Restore: bulk torrent delete failed, retry individually")
		for i, hash := range targets {
			r.tracker.reached(stepsBefore + i)
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := r.svc.torrentWriter.DeleteTorrents(ctx, instanceID, []string{hash}, false, restoreActor); err != nil {
				appendRestoreError(r.errs, "delete_torrent", hash, err)
				continue
			}
			r.applied.Torrents.Deleted = append(r.applied.Torrents.Deleted, hash)
		}
	} else {
		r.applied.Torrents.Deleted = append(r.applied.Torrents.Deleted, targets...)
	}

	return nil
}

func buildHashSet(items []string) map[infohash.Hash]struct{} {
	if len(items) == 0 {
		return nil
	}
	set := make(map[infohash.Hash]struct{}, len(items))
	for _, hash := range infohash.ParseAll(items) {
		if !hash.IsZero() {
			set[hash] = struct{}{}
		}
	}
	if len(set) == 0 {
		return nil
	}
	return set
}

func shouldSkipTorrent(hash string, exclude map[infohash.Hash]struct{}) bool {
	parsed, err := infohash.Parse(hash)
	_, skip := exclude[parsed]
	return err == nil && skip
}

func (s *Service) loadTorrentBlobData(blobPath string) ([]byte, error) {
	abs := s.ResolveBackupPath(blobPath)
	if abs == "" {
		return nil, fmt.Errorf("invalid torrent blob path %q", blobPath)
	}
	data, err := os.ReadFile(abs)
	if err != nil {
		return nil, fmt.Errorf("read torrent blob %q: %w", blobPath, err)
	}
	return data, nil
}

func appendRestoreError(errs *[]RestoreError, operation, target string, err error) {
	if err == nil {
		return
	}
	*errs = append(*errs, RestoreError{
		Operation: operation,
		Target:    target,
		Message:   err.Error(),
	})
}

func asString(value any) string {
	if value == nil {
		return ""
	}
	switch v := value.(type) {
	case string:
		return v
	case *string:
		if v == nil {
			return ""
		}
		return *v
	default:
		return fmt.Sprintf("%v", value)
	}
}

func asStringSlice(value any) []string {
	if value == nil {
		return nil
	}
	switch v := value.(type) {
	case []string:
		return cloneStringSlice(v)
	case *[]string:
		if v == nil {
			return nil
		}
		return cloneStringSlice(*v)
	case string:
		if strings.TrimSpace(v) == "" {
			return nil
		}
		parts := strings.Split(v, ",")
		out := make([]string, 0, len(parts))
		for _, part := range parts {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				out = append(out, trimmed)
			}
		}
		return out
	default:
		return nil
	}
}

var restoreActor = qbittorrent.Actor{Kind: qbittorrent.ActorBackupRestore}
