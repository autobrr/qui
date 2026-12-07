// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"errors"
	"strings"

	"github.com/autobrr/qui/internal/models"
)

func validateRuleFreeSpaceSource(rule *models.Automation, instance *models.Instance) error {
	source := rule.FreeSpaceSource
	if source == nil {
		return nil
	}
	if (source.Type == models.FreeSpaceSourcePath || source.Type == models.FreeSpaceSourceAllowance) && windowsLocalPathSource(instance) {
		return ruleError(errMsgWindowsPathSourceNotSupported)
	}
	if msg, err := validateFreeSpaceSource(source, instance, ruleUsesCondition(rule, FieldFreeSpace)); err != nil {
		return ruleError(msg)
	}
	return nil
}

func validateFreeSpaceSource(source *models.FreeSpaceSource, instance *models.Instance, usesFreeSpace bool) (msg string, err error) {
	if !usesFreeSpace {
		return "", nil
	}

	if source == nil || source.Type == "" || source.Type == models.FreeSpaceSourceQBittorrent {
		return "", nil
	}

	switch source.Type {
	case models.FreeSpaceSourcePath:
		return validateFreeSpacePathSource(source, instance)
	case models.FreeSpaceSourceAllowance:
		return validateFreeSpaceAllowanceSource(source, instance)
	case models.FreeSpaceSourceQbitPath:
		if strings.TrimSpace(source.Path) == "" {
			return "Free space path source requires a path", errors.New("path required")
		}
		return "", nil
	default:
		return "Invalid free space source type. Use 'qbittorrent', 'path', 'qbitPath' or 'allowance'.", errors.New("invalid source type")
	}
}

func validateFreeSpacePathSource(source *models.FreeSpaceSource, instance *models.Instance) (msg string, err error) {
	if instance == nil || !models.FilesystemCapabilitiesOf(instance).Read {
		return errMsgPathSourceAccessRequired, errors.New("filesystem access required for path source")
	}

	return validateFreeSpaceSourcePath(source.Path)
}

func validateFreeSpaceAllowanceSource(source *models.FreeSpaceSource, instance *models.Instance) (msg string, err error) {
	if windowsLocalPathSource(instance) {
		return errMsgWindowsPathSourceNotSupported, errors.New("allowance source not supported on Windows with local access")
	}
	if instance == nil || !models.FilesystemCapabilitiesOf(instance).Identity {
		return errMsgAllowanceSourceAccessRequired, errors.New("file identity required for allowance source")
	}
	if source.AllowanceBytes <= 0 {
		return "Free space allowance must be above 0", errors.New("allowance required")
	}
	return validateFreeSpaceSourcePath(source.Path)
}

func validateFreeSpaceSourcePath(sourcePath string) (msg string, err error) {
	if sourcePath == "" {
		return "Free space path source requires a path", errors.New("path required")
	}

	if !strings.HasPrefix(sourcePath, "/") {
		return "Free space path must be an absolute path (start with /)", errors.New("path must be absolute")
	}

	if strings.Contains(sourcePath, "..") {
		return "Free space path cannot contain '..'", errors.New("path contains parent directory reference")
	}

	return "", nil
}
