// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package externalprograms

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
)

func TestBuildCommand_Windows(t *testing.T) {
	service := &Service{}
	ctx := t.Context()
	assertWindowsCmdPath := func(t *testing.T, path string) {
		t.Helper()
		assert.Equal(t, "cmd.exe", strings.ToLower(filepath.Base(path)))
	}

	t.Run("terminal mode runs cmd /k in a new console", func(t *testing.T) {
		program := &models.ExternalProgram{
			Path:        "C:\\Programs\\test.exe",
			UseTerminal: true,
		}
		cmd, _ := service.buildCommand(ctx, program, []string{"arg1", "arg2"})

		assertWindowsCmdPath(t, cmd.Path)
		assert.Equal(t, []string{"cmd.exe", "/d", "/e:on", "/v:off", "/s", "/k", program.Path, "arg1", "arg2"}, cmd.Args)
		assert.Contains(t, cmd.Env, "QUI_EXTERNAL_PROGRAM_PATH="+program.Path)
	})

	t.Run("direct mode launches the executable without a shell", func(t *testing.T) {
		program := &models.ExternalProgram{
			Path:        "C:\\Programs\\test.exe",
			UseTerminal: false,
		}
		cmd, launcher := service.buildCommand(ctx, program, []string{"arg1"})
		assert.Equal(t, program.Path, cmd.Path)
		assert.Equal(t, []string{program.Path, "arg1"}, cmd.Args)
		assert.False(t, launcher.releaseOnStart, "the service owns an unclassified process")
	})

	t.Run("terminal mode with no arguments", func(t *testing.T) {
		program := &models.ExternalProgram{
			Path:        "C:\\Programs\\test.exe",
			UseTerminal: true,
		}
		cmd, _ := service.buildCommand(ctx, program, nil)

		assertWindowsCmdPath(t, cmd.Path)
		assert.Equal(t, []string{"cmd.exe", "/d", "/e:on", "/v:off", "/s", "/k", program.Path}, cmd.Args)
	})

	t.Run("direct mode with no arguments", func(t *testing.T) {
		program := &models.ExternalProgram{
			Path:        "C:\\Programs\\test.exe",
			UseTerminal: false,
		}
		cmd, _ := service.buildCommand(ctx, program, nil)

		assert.Equal(t, program.Path, cmd.Path)
		assert.Equal(t, []string{program.Path}, cmd.Args)
	})
}

func TestIsPathAllowed_Windows(t *testing.T) {
	t.Run("case insensitive matching on Windows", func(t *testing.T) {
		s := &Service{
			config: &domain.Config{
				ExternalProgramAllowList: []string{"C:\\Programs"},
			},
		}

		assert.True(t, s.IsPathAllowed("C:\\Programs\\test.exe"))
		assert.True(t, s.IsPathAllowed("c:\\programs\\test.exe"))
		assert.True(t, s.IsPathAllowed("C:\\PROGRAMS\\TEST.EXE"))
	})

	t.Run("Windows path separators", func(t *testing.T) {
		s := &Service{
			config: &domain.Config{
				ExternalProgramAllowList: []string{"C:\\Programs\\Scripts"},
			},
		}

		assert.True(t, s.IsPathAllowed("C:\\Programs\\Scripts\\test.bat"))
		assert.False(t, s.IsPathAllowed("C:\\Programs\\Other\\test.bat"))
	})
}
