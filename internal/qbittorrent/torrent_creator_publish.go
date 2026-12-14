// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/redact"
)

func (sm *SyncManager) publishCreatorResults(ctx context.Context, job *localCreation, sourceIsDir bool, artifacts []CreatorArtifact, files [][]byte, hashes []infohash.Hash) string {
	p := job.params
	source := filepath.Clean(p.SourcePath)
	renamed := p.Name != "" && p.Name != filepath.Base(source)
	seed := p.StartSeeding == nil || *p.StartSeeding
	var warnings []string
	if seed && renamed && !sourceIsDir {
		warnings = append(warnings, "Skipped seeding because the torrent name differs from the source filename")
		seed = false
	}
	added := infohash.NewSet()
	for i, data := range files {
		if ctx.Err() != nil {
			break
		}
		if p.TorrentFilePath != "" {
			path := p.TorrentFilePath
			if len(files) > 1 {
				ext := filepath.Ext(path)
				path = fmt.Sprintf("%s-%d%s", strings.TrimSuffix(path, ext), i+1, ext)
			}
			if err := saveCreatorTorrent(path, data); err != nil {
				log.Warn().Str("error", redact.StripURLs(err.Error())).Str("taskID", job.status.TaskID).Int("artifact", i+1).Msg("Could not save created torrent")
				warnings = append(warnings, fmt.Sprintf("Could not save torrent %d on the qui host", i+1))
			} else {
				artifacts[i].FilePath = path
			}
		}
		if !seed {
			continue
		}
		if added.Has(hashes[i]) {
			warnings = append(warnings, fmt.Sprintf("Torrent %d has the same infohash as a torrent already sent to qBittorrent", i+1))
			continue
		}
		options := map[string]string{
			"savepath": filepath.Dir(source), "skip_checking": "true",
			"paused": "false", "stopped": "false", "autoTMM": "false", "contentLayout": "Original",
		}
		if renamed {
			options["savepath"], options["contentLayout"] = source, "NoSubfolder"
		}
		err := sm.seedCreatorTorrent(ctx, job, data, options)
		if errors.Is(err, errCreatorEndpointChanged) {
			warnings = append(warnings, "Skipped seeding because the "+err.Error())
			seed = false
			continue
		}
		if err != nil {
			log.Warn().Str("error", redact.StripURLs(err.Error())).Str("taskID", job.status.TaskID).Int("artifact", i+1).Msg("Could not add created torrent")
			warnings = append(warnings, fmt.Sprintf("Could not add torrent %d to qBittorrent", i+1))
		} else {
			added.Add(hashes[i])
		}
	}
	return strings.Join(warnings, ". ")
}

var errCreatorEndpointChanged = errors.New("qBittorrent endpoint changed after submission")

func (sm *SyncManager) seedCreatorTorrent(ctx context.Context, job *localCreation, data []byte, options map[string]string) error {
	instance, err := sm.creatorInstance(ctx, job.instanceID)
	if err != nil {
		return err
	}
	endpoint, _, _ := splitHostUserinfo(instance.Host)
	if endpoint != job.endpoint {
		return errCreatorEndpointChanged
	}
	client, err := sm.clientPool.GetClient(ctx, job.instanceID)
	if err != nil {
		return err
	}
	if client.endpoint != job.endpoint {
		return errCreatorEndpointChanged
	}
	response, err := sm.addTorrentWithClient(ctx, client, data, options)
	if err != nil {
		return err
	}
	if response.FailureCount > 0 {
		return errors.New("qBittorrent rejected the created torrent")
	}
	return nil
}

func saveCreatorTorrent(path string, data []byte) error {
	parent, name := filepath.Split(path)
	root, err := os.OpenRoot(parent)
	if err != nil {
		return err
	}
	defer root.Close()
	temp := ".qui-creator-" + rand.Text() + ".tmp"
	if err := writeCreatorFile(root, temp, data); err != nil {
		return err
	}
	defer func() { _ = root.Remove(temp) }()
	err = root.Link(temp, name)
	if err == nil || errors.Is(err, os.ErrExist) {
		return err
	}
	return writeCreatorFile(root, name, data)
}

func writeCreatorFile(root *os.Root, name string, data []byte) error {
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		_ = root.Remove(name)
		return err
	}
	return nil
}
