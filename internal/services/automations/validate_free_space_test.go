// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"

	"github.com/autobrr/qui/internal/models"
)

func TestValidateFreeSpaceSource(t *testing.T) {
	tests := []struct {
		name          string
		source        *models.FreeSpaceSource
		instance      *models.Instance
		usesFreeSpace bool
		wantErr       bool
	}{
		{
			name:          "nil source is valid",
			source:        nil,
			instance:      &models.Instance{HasLocalFilesystemAccess: false},
			usesFreeSpace: true,
			wantErr:       false,
		},
		{
			name:          "qbittorrent source is always valid",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceQBittorrent},
			instance:      &models.Instance{HasLocalFilesystemAccess: false},
			usesFreeSpace: true,
			wantErr:       false,
		},
		{
			name:          "path source without local access returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/mnt/data"},
			instance:      &models.Instance{HasLocalFilesystemAccess: false},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "path source with SSH access is valid on every host",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/mnt/data"},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey"},
			usesFreeSpace: true,
			wantErr:       false,
		},
		{
			name:          "path source with SSH host but no host key pin returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/mnt/data"},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key"},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "path source without path returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: ""},
			instance:      &models.Instance{HasLocalFilesystemAccess: true},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "path source with relative path returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "relative/path"},
			instance:      &models.Instance{HasLocalFilesystemAccess: true},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "path source with .. returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/mnt/../data"},
			instance:      &models.Instance{HasLocalFilesystemAccess: true},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "any source is valid when FREE_SPACE not used",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "invalid"},
			instance:      &models.Instance{HasLocalFilesystemAccess: false},
			usesFreeSpace: false,
			wantErr:       false,
		},
		{
			name:          "qbitPath source needs no filesystem access",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceQbitPath, Path: `D:\downloads`},
			instance:      &models.Instance{HasLocalFilesystemAccess: false},
			usesFreeSpace: true,
			wantErr:       false,
		},
		{
			name:          "allowance source with shell access is valid",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/home/user", AllowanceBytes: 1500},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec},
			usesFreeSpace: true,
			wantErr:       false,
		},
		{
			name:          "qbitPath source without path returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceQbitPath, Path: "   "},
			instance:      &models.Instance{HasLocalFilesystemAccess: true},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "allowance source with file transfer only returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/home/user", AllowanceBytes: 1500},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierSFTP},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "allowance source without filesystem access returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/home/user", AllowanceBytes: 1500},
			instance:      &models.Instance{},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "allowance source without an allowance returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "/home/user"},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "allowance source with relative path returns 400",
			source:        &models.FreeSpaceSource{Type: models.FreeSpaceSourceAllowance, Path: "home/user", AllowanceBytes: 1500},
			instance:      &models.Instance{SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec},
			usesFreeSpace: true,
			wantErr:       true,
		},
		{
			name:          "unknown type returns 400",
			source:        &models.FreeSpaceSource{Type: "unknown"},
			instance:      &models.Instance{HasLocalFilesystemAccess: true},
			usesFreeSpace: true,
			wantErr:       true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := validateFreeSpaceSource(tt.source, tt.instance, tt.usesFreeSpace)
			if (err != nil) != tt.wantErr {
				t.Errorf("validateFreeSpaceSource() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
