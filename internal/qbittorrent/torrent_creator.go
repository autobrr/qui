// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/redact"
)

type CreatorTracker struct {
	AnnounceURL string  `json:"announceURL"`
	Source      *string `json:"source,omitempty"`
}

type CreatorParams struct {
	qbt.TorrentCreationParams
	SourceHost      string           `json:"sourceHost,omitempty"`
	TrackerTargets  []CreatorTracker `json:"trackerTargets,omitempty"`
	TrackerMode     string           `json:"trackerMode,omitempty"`
	ForceNewHash    bool             `json:"forceNewHash,omitempty"`
	ExcludePatterns []string         `json:"excludePatterns,omitempty"`
	IncludePatterns []string         `json:"includePatterns,omitempty"`
	Entropy         bool             `json:"entropy,omitempty"`
	Name            string           `json:"name,omitempty"`
	NoDate          bool             `json:"noDate,omitempty"`
	NoCreator       bool             `json:"noCreator,omitempty"`
	MaxPieceLength  int              `json:"maxPieceLength,omitempty"`
}

type CreatorArtifact struct {
	Index        int      `json:"index"`
	TrackerHosts []string `json:"trackerHosts,omitempty"`
	PieceSize    int      `json:"pieceSize"`
	Reused       bool     `json:"reused"`
	FilePath     string   `json:"filePath,omitempty"`
}

type CreatorWarning struct {
	Code    string   `json:"code"`
	Number  int      `json:"number,omitempty"`
	Options []string `json:"options,omitempty"`
}

type CreatorTask struct {
	qbt.TorrentCreationTask
	Engine    string            `json:"engine"`
	Phase     string            `json:"phase,omitempty"`
	ErrorCode string            `json:"errorCode,omitempty"`
	Warnings  []CreatorWarning  `json:"warnings,omitempty"`
	Artifacts []CreatorArtifact `json:"artifacts,omitempty"`
}

var (
	ErrInvalidCreatorParams  = errors.New("invalid torrent creator parameters")
	ErrCreatorActive         = errors.New("torrent creation is still in progress")
	ErrCreatorLocalForbidden = errors.New("torrent creation on the qui host requires the web UI")
	errCreatorStorageFull    = errors.New("torrent download storage is full. Download any files you need, delete completed local creation tasks, and try again")
	errCreatorTaskTooLarge   = errors.New("this creation task exceeds the torrent download storage limit. Create fewer torrents at once or use a larger piece size")
)

const (
	localCreatorPrefix    = "mkbrr-"
	creatorArtifactBudget = 128 << 20
)

type localCreation struct {
	instanceID    int
	endpoint      string
	allowInstance func(int) bool
	params        CreatorParams
	status        CreatorTask
	files         [][]byte
}

type remoteCreation struct {
	added    string
	warnings []CreatorWarning
}

type torrentCreator struct {
	aliasStat func(string) (os.FileInfo, error)

	mu            sync.Mutex
	jobs          map[string]*localCreation
	artifactBytes int
	pending       []*localCreation
	remote        map[int]map[string]remoteCreation
	ready         chan struct{}
	worker        sync.WaitGroup
	stopped       bool
}

func (sm *SyncManager) CreateTorrent(ctx context.Context, instanceID int, params CreatorParams, allowLocal bool, allowInstance func(int) bool) (*qbt.TorrentCreationTaskResponse, error) {
	if !allowLocal && params.SourceHost == "qui" {
		return nil, ErrCreatorLocalForbidden
	}
	if err := params.checkTargets(); err != nil {
		return nil, err
	}
	instance, err := sm.creatorInstance(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	local := allowLocal && (params.SourceHost == "qui" || (params.SourceHost == "" && instance.HasLocalFilesystemAccess))
	if local && params.localCompatible() && creatorSourceReadable(params.SourcePath) {
		if err := params.checkLocal(); err != nil {
			return nil, err
		}
		return sm.enqueueCreation(ctx, instance, params, allowInstance)
	}
	if params.SourceHost == "qui" {
		return nil, fmt.Errorf("%w: the qui host needs a readable source path, v1 format, and no alignment options", ErrInvalidCreatorParams)
	}

	if (len(params.IncludePatterns) > 0 || len(params.ExcludePatterns) > 0) &&
		(params.StartSeeding == nil || *params.StartSeeding) {
		return nil, fmt.Errorf("%w: file filters require a local v1 source when seeding is enabled", ErrInvalidCreatorParams)
	}
	targets := params.targets()
	if params.TrackerMode == "individual" && len(targets) > 1 {
		return nil, fmt.Errorf("%w: individual tracker torrents require a local v1 source", ErrInvalidCreatorParams)
	}
	if len(targets) > 0 {
		params.Source = targets[0].source
		for _, target := range targets[1:] {
			if target.source != params.Source {
				return nil, fmt.Errorf("%w: different tracker sources require a local v1 source", ErrInvalidCreatorParams)
			}
		}
	}
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	added := creatorNow()
	response, err := client.api.CreateTorrentCtx(ctx, params.TorrentCreationParams)
	if err != nil {
		return nil, err
	}
	c := &sm.torrentCreator
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.remote == nil {
		c.remote = make(map[int]map[string]remoteCreation)
	}
	if c.remote[instanceID] == nil {
		c.remote[instanceID] = make(map[string]remoteCreation)
	}
	c.remote[instanceID][response.TaskID] = remoteCreation{added: added, warnings: params.fallbackWarnings()}
	return response, nil
}

func creatorSourceReadable(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	info, err := os.Stat(path)
	if err != nil || (!info.IsDir() && !info.Mode().IsRegular()) {
		return false
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	if info.IsDir() {
		_, err = file.Readdirnames(1)
	}
	return err == nil || errors.Is(err, io.EOF)
}

func (sm *SyncManager) creatorInstance(ctx context.Context, instanceID int) (*models.Instance, error) {
	instance, err := sm.clientPool.instanceStore.Get(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	if !instance.IsActive {
		return nil, ErrInstanceDisabled
	}
	return instance, nil
}

func (params CreatorParams) localCompatible() bool {
	return (params.Format == "" || params.Format == qbt.TorrentFormatV1) &&
		!params.OptimizeAlignment && params.PaddedFileSizeLimit == 0
}

func (params *CreatorParams) checkTargets() error {
	if params.TrackerMode != "" && params.TrackerMode != "auto" && params.TrackerMode != "individual" {
		return fmt.Errorf("%w: trackerMode must be auto or individual", ErrInvalidCreatorParams)
	}
	if params.SourceHost != "" && params.SourceHost != "qui" && params.SourceHost != "qbittorrent" {
		return fmt.Errorf("%w: sourceHost must be qui or qbittorrent", ErrInvalidCreatorParams)
	}
	if len(params.TrackerTargets) == 0 {
		return nil
	}
	if len(params.Trackers) > 0 {
		return fmt.Errorf("%w: use either trackerTargets or trackers", ErrInvalidCreatorParams)
	}
	params.Trackers = make([]string, 0, len(params.TrackerTargets))
	for _, target := range params.TrackerTargets {
		if trackerHost(target.AnnounceURL) == "" {
			return fmt.Errorf("%w: trackerTargets must contain valid announce URLs", ErrInvalidCreatorParams)
		}
		params.Trackers = append(params.Trackers, target.AnnounceURL)
	}
	return nil
}

func trackerHost(announce string) string {
	u, err := url.Parse(announce)
	if err != nil || u.Hostname() == "" || strings.ContainsAny(announce, "|\r\n") ||
		(u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "udp") {
		return ""
	}
	return u.Hostname()
}

func (params CreatorParams) fallbackWarnings() []CreatorWarning {
	var options []string
	if len(params.IncludePatterns) > 0 {
		options = append(options, "includePatterns")
	}
	if len(params.ExcludePatterns) > 0 {
		options = append(options, "excludePatterns")
	}
	if params.Entropy {
		options = append(options, "entropy")
	}
	if params.Name != "" {
		options = append(options, "nameOverride")
	}
	if params.NoDate {
		options = append(options, "noDate")
	}
	if params.NoCreator {
		options = append(options, "noCreator")
	}
	if params.MaxPieceLength != 0 {
		options = append(options, "maxPieceLength")
	}
	if len(params.Trackers) > 0 {
		options = append(options, "trackerRules")
	}
	if len(options) == 0 {
		return nil
	}
	return []CreatorWarning{{Code: "skippedOptions", Options: options}}
}

func (sm *SyncManager) enqueueCreation(ctx context.Context, instance *models.Instance, params CreatorParams, allowInstance func(int) bool) (*qbt.TorrentCreationTaskResponse, error) {
	id := localCreatorPrefix + rand.Text()
	c := &sm.torrentCreator
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopped {
		return nil, ErrPoolClosed
	}
	if _, err := sm.creatorInstance(ctx, instance.ID); err != nil {
		return nil, err
	}
	endpoint, _, _ := splitHostUserinfo(instance.Host)
	job := &localCreation{
		instanceID:    instance.ID,
		endpoint:      endpoint,
		allowInstance: allowInstance,
		params:        params,
		status: CreatorTask{
			Engine: "mkbrr",
			TorrentCreationTask: qbt.TorrentCreationTask{
				TaskID: id, SourcePath: params.SourcePath, TorrentFilePath: params.TorrentFilePath,
				Format: qbt.TorrentFormatV1, Private: params.Private, Comment: params.Comment,
				Source: params.Source, Status: qbt.TorrentCreationStatusQueued, TimeAdded: creatorNow(),
			},
		},
	}
	if c.jobs == nil {
		c.jobs = make(map[string]*localCreation)
	}
	c.jobs[id] = job
	c.pending = append(c.pending, job)
	select {
	case c.ready <- struct{}{}:
	default:
	}
	return &qbt.TorrentCreationTaskResponse{TaskID: id}, nil
}

func (sm *SyncManager) runCreations(ctx context.Context) {
	c := &sm.torrentCreator
	for {
		c.mu.Lock()
		if c.stopped || ctx.Err() != nil {
			c.mu.Unlock()
			return
		}
		if len(c.pending) == 0 {
			c.mu.Unlock()
			select {
			case <-ctx.Done():
				return
			case <-c.ready:
				continue
			}
		}
		job := c.pending[0]
		c.pending[0] = nil
		c.pending = c.pending[1:]
		job.status.Status = qbt.TorrentCreationStatusRunning
		job.status.TimeStarted = creatorNow()
		c.mu.Unlock()

		artifacts, files, warnings, err := sm.createLocalTorrent(ctx, job)
		c.mu.Lock()
		if c.jobs[job.status.TaskID] != job {
			c.mu.Unlock()
			continue
		}
		job.params = CreatorParams{}
		job.endpoint = ""
		job.allowInstance = nil
		job.status.TimeFinished = creatorNow()
		job.status.Phase = ""
		if err != nil {
			job.status.Status = qbt.TorrentCreationStatusFailed
			job.status.ErrorMessage = redact.StripURLs(err.Error())
			switch {
			case errors.Is(err, errCreatorStorageFull):
				job.status.ErrorCode = "artifactStorageFull"
			case errors.Is(err, errCreatorTaskTooLarge):
				job.status.ErrorCode = "artifactTaskTooLarge"
			}
		} else {
			job.status.Status = qbt.TorrentCreationStatusFinished
			job.status.Artifacts = artifacts
			job.status.Progress = 100
			if len(artifacts) == 1 {
				job.status.PieceSize = artifacts[0].PieceSize
			}
			job.status.Warnings = warnings
			job.files = files
			for _, file := range files {
				c.artifactBytes += len(file)
			}
		}
		c.mu.Unlock()
	}
}

func (c *torrentCreator) availableArtifactBytes() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return creatorArtifactBudget - c.artifactBytes
}

func (c *torrentCreator) stop() {
	c.mu.Lock()
	c.stopped = true
	c.pending = nil
	c.mu.Unlock()
	c.worker.Wait()
}

func creatorNow() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func compareCreatorTasks(a, b CreatorTask) int {
	for _, layout := range []string{time.RFC3339, time.ANSIC} {
		timeA, _ := time.Parse(layout, a.TimeAdded)
		timeB, _ := time.Parse(layout, b.TimeAdded)
		if order := timeB.Compare(timeA); order != 0 {
			return order
		}
	}
	return 0
}

func (sm *SyncManager) GetTorrentCreationStatus(ctx context.Context, instanceID int, taskID, engine string, allowLocal bool) ([]CreatorTask, error) {
	if _, err := sm.creatorInstance(ctx, instanceID); err != nil {
		return nil, err
	}
	tasks := make([]CreatorTask, 0)
	if allowLocal && engine != "qbittorrent" {
		c := &sm.torrentCreator
		c.mu.Lock()
		for id, job := range c.jobs {
			if job.instanceID == instanceID && (taskID == "" || id == taskID) {
				tasks = append(tasks, job.status)
			}
		}
		c.mu.Unlock()
	}
	if engine == "mkbrr" || strings.HasPrefix(taskID, localCreatorPrefix) {
		if taskID != "" && len(tasks) == 0 {
			return nil, qbt.ErrTorrentCreationTaskNotFound
		}
	} else {
		remote, err := sm.remoteCreations(ctx, instanceID, taskID)
		if err != nil && (taskID != "" || !errors.Is(err, qbt.ErrUnsupportedVersion)) {
			return nil, err
		}
		tasks = append(tasks, remote...)
	}
	slices.SortFunc(tasks, compareCreatorTasks)
	return tasks, nil
}

func (sm *SyncManager) remoteCreations(ctx context.Context, instanceID int, taskID string) ([]CreatorTask, error) {
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	remote, err := client.api.GetTorrentCreationStatusCtx(ctx, taskID)
	if err != nil {
		return nil, err
	}
	c := &sm.torrentCreator
	c.mu.Lock()
	defer c.mu.Unlock()
	tasks := make([]CreatorTask, 0, len(remote))
	for _, task := range remote {
		task.ErrorMessage = redact.StripURLs(task.ErrorMessage)
		sent := c.remote[instanceID][task.TaskID]
		if sent.added != "" {
			task.TimeAdded = sent.added
		}
		tasks = append(tasks, CreatorTask{TorrentCreationTask: task, Engine: "qbittorrent", Warnings: sent.warnings})
	}
	return tasks, nil
}

func (sm *SyncManager) GetActiveTaskCount(ctx context.Context, instanceID int, allowLocal bool) int {
	count := 0
	if allowLocal {
		count = sm.GetActiveLocalTaskCount(instanceID)
	}
	if client, err := sm.clientPool.GetClient(ctx, instanceID); err == nil {
		count += client.GetActiveTaskCount(ctx)
	}
	return count
}

func (sm *SyncManager) GetActiveLocalTaskCount(instanceID int) int {
	c := &sm.torrentCreator
	c.mu.Lock()
	defer c.mu.Unlock()
	count := 0
	for _, job := range c.jobs {
		if job.instanceID == instanceID && (job.status.Status == qbt.TorrentCreationStatusQueued ||
			job.status.Status == qbt.TorrentCreationStatusRunning) {
			count++
		}
	}
	return count
}

func (sm *SyncManager) GetTorrentCreationFile(ctx context.Context, instanceID int, taskID string, artifact int, allowLocal bool) ([]byte, error) {
	if _, err := sm.creatorInstance(ctx, instanceID); err != nil {
		return nil, err
	}
	if !strings.HasPrefix(taskID, localCreatorPrefix) {
		if artifact > 0 {
			return nil, qbt.ErrTorrentCreationTaskNotFound
		}
		client, err := sm.clientPool.GetClient(ctx, instanceID)
		if err != nil {
			return nil, err
		}
		return client.api.GetTorrentFileCtx(ctx, taskID)
	}
	if !allowLocal {
		return nil, qbt.ErrTorrentCreationTaskNotFound
	}
	c := &sm.torrentCreator
	c.mu.Lock()
	defer c.mu.Unlock()
	job := c.jobs[taskID]
	if job == nil || job.instanceID != instanceID {
		return nil, qbt.ErrTorrentCreationTaskNotFound
	}
	switch job.status.Status {
	case qbt.TorrentCreationStatusFailed:
		return nil, qbt.ErrTorrentCreationFailed
	case qbt.TorrentCreationStatusFinished:
		if artifact < 0 && len(job.files) == 1 {
			artifact = 0
		}
		if artifact < 0 {
			return nil, fmt.Errorf("%w: select an artifact for this task", ErrInvalidCreatorParams)
		}
		if artifact >= len(job.files) {
			return nil, qbt.ErrTorrentCreationTaskNotFound
		}
		return job.files[artifact], nil
	default:
		return nil, qbt.ErrTorrentCreationUnfinished
	}
}

func (sm *SyncManager) DeleteTorrentCreationTask(ctx context.Context, instanceID int, taskID string, allowLocal bool) error {
	if _, err := sm.creatorInstance(ctx, instanceID); err != nil {
		return err
	}
	c := &sm.torrentCreator
	if !strings.HasPrefix(taskID, localCreatorPrefix) {
		client, err := sm.clientPool.GetClient(ctx, instanceID)
		if err != nil {
			return err
		}
		if err := client.api.DeleteTorrentCreationTaskCtx(ctx, taskID); err != nil {
			return err
		}
		c.mu.Lock()
		delete(c.remote[instanceID], taskID)
		c.mu.Unlock()
		return nil
	}
	if !allowLocal {
		return qbt.ErrTorrentCreationTaskNotFound
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	job := c.jobs[taskID]
	if job == nil || job.instanceID != instanceID {
		return qbt.ErrTorrentCreationTaskNotFound
	}
	if job.status.Status == qbt.TorrentCreationStatusRunning || job.status.Status == qbt.TorrentCreationStatusQueued {
		return ErrCreatorActive
	}
	c.removeJob(taskID, job)
	return nil
}

func (c *torrentCreator) removeInstance(instanceID int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for id, job := range c.jobs {
		if job.instanceID == instanceID {
			c.removeJob(id, job)
		}
	}
	c.pending = slices.DeleteFunc(c.pending, func(job *localCreation) bool { return job.instanceID == instanceID })
}

func (c *torrentCreator) removeJob(taskID string, job *localCreation) {
	for _, file := range job.files {
		c.artifactBytes -= len(file)
	}
	delete(c.jobs, taskID)
}
