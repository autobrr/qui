// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/automations"
)

type GlobalRunResult struct {
	Instances []automations.InstanceRun `json:"instances"`
}

type GlobalCheckResult struct {
	TagRemovalRiskOn []automations.TagRemovalRisk `json:"tagRemovalRiskOn,omitempty"`
	WillNotRunOn     []automations.InstanceSkip   `json:"willNotRunOn"`
}

type MoveToGlobalRequest struct {
	InstanceID int `json:"instanceId"`
	RuleID     int `json:"ruleId"`
}

func (h *AutomationHandler) ReorderGlobal(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		OrderedIDs []int `json:"orderedIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload.OrderedIDs) == 0 {
		RespondError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if err := h.store.Reorder(r.Context(), models.GlobalRuleOwner(), payload.OrderedIDs); err != nil {
		log.Error().Err(err).Msg("failed to reorder Global automations")
		RespondError(w, http.StatusInternalServerError, "Failed to reorder automations")
		return
	}
	RespondJSON(w, r, http.StatusNoContent, nil)
}

func (h *AutomationHandler) ApplyGlobalRuleNow(w http.ResponseWriter, r *http.Request) {
	ruleID, ok := parseRuleID(w, r)
	if !ok {
		return
	}
	rule, err := h.store.Get(r.Context(), models.GlobalRuleOwner(), ruleID)
	if errors.Is(err, sql.ErrNoRows) {
		RespondError(w, http.StatusNotFound, "Automation not found")
		return
	}
	if err != nil {
		log.Error().Err(err).Int("automationID", ruleID).Msg("failed to get Global automation for manual run")
		RespondError(w, http.StatusInternalServerError, "Failed to run automation")
		return
	}
	if h.service == nil {
		RespondError(w, http.StatusServiceUnavailable, "Automations service not available")
		return
	}

	runs, err := h.service.ApplyGlobalRuleNow(r.Context(), rule)
	if err != nil {
		log.Error().Err(err).Int("automationID", ruleID).Msg("automations: manual run of a Global rule failed")
		RespondError(w, http.StatusInternalServerError, "Failed to run automation")
		return
	}
	status := http.StatusAccepted
	if slices.ContainsFunc(runs, func(run automations.InstanceRun) bool {
		return run.Status != automations.InstanceRan && run.Status != automations.InstanceExcluded
	}) {
		status = http.StatusServiceUnavailable
	}
	RespondJSON(w, r, status, GlobalRunResult{Instances: runs})
}

func (h *AutomationHandler) PreviewGlobal(w http.ResponseWriter, r *http.Request) {
	instanceID, ok := h.globalRunTarget(w, r)
	if !ok {
		return
	}
	h.preview(w, r, models.GlobalRuleOwner(), instanceID)
}

func (h *AutomationHandler) DryRunGlobal(w http.ResponseWriter, r *http.Request) {
	instanceID, ok := h.globalRunTarget(w, r)
	if !ok {
		return
	}
	payload, status, msg := h.decodeGlobalPayload(r, nil, false)
	if payload == nil {
		RespondError(w, status, msg)
		return
	}
	h.dryRun(w, r, payload.toModel(models.GlobalRuleOwner(), 0), instanceID)
}

func (h *AutomationHandler) CheckGlobal(w http.ResponseWriter, r *http.Request) {
	var payload AutomationPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if status, msg := h.checkSelection(r, &payload, models.GlobalRuleOwner(), nil, false); status != 0 {
		RespondError(w, status, msg)
		return
	}
	if payload.Conditions == nil {
		payload.Conditions = &models.ActionConditions{}
	}
	if h.service == nil {
		RespondError(w, http.StatusServiceUnavailable, "Automations service not available")
		return
	}
	skips, risks, err := h.service.CheckGlobalRule(r.Context(), payload.toModel(models.GlobalRuleOwner(), 0))
	if err != nil {
		log.Error().Err(err).Msg("automations: failed to check where a Global rule runs")
		RespondError(w, http.StatusInternalServerError, "Failed to check automation")
		return
	}
	answer := GlobalCheckResult{WillNotRunOn: skips, TagRemovalRiskOn: risks}
	if answer.WillNotRunOn == nil {
		answer.WillNotRunOn = []automations.InstanceSkip{}
	}
	RespondJSON(w, r, http.StatusOK, answer)
}

var errKeyCannotRunProgram = errors.New("the API key cannot run a program")

func (h *AutomationHandler) MoveToGlobal(w http.ResponseWriter, r *http.Request) {
	var payload MoveToGlobalRequest
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.InstanceID <= 0 || payload.RuleID <= 0 {
		RespondError(w, http.StatusBadRequest, "Send the instanceId and the ruleId of the rule to move")
		return
	}
	moved, err := h.store.MoveToGlobal(r.Context(), payload.InstanceID, payload.RuleID, func(rule *models.Automation) error {
		if runsProgram(rule.Conditions) && !middleware.Holds(r, models.AreaExternalPrograms, models.LevelRun) {
			return errKeyCannotRunProgram
		}
		return automations.GlobalRuleError(rule)
	})
	var refusal *automations.RuleError
	switch {
	case errors.Is(err, sql.ErrNoRows):
		RespondError(w, http.StatusNotFound, "Automation not found")
		return
	case errors.Is(err, errKeyCannotRunProgram):
		RespondError(w, http.StatusForbidden, middleware.NeedsPermission(models.AreaExternalPrograms, models.LevelRun))
		return
	case errors.As(err, &refusal):
		RespondError(w, http.StatusBadRequest, refusal.Error())
		return
	case errors.Is(err, models.ErrRuleChanged):
		RespondError(w, http.StatusConflict, "The rule changed while it moved. Try again.")
		return
	}
	if err != nil {
		log.Error().Err(err).Int("instanceID", payload.InstanceID).Int("automationID", payload.RuleID).Msg("failed to move automation to Global")
		RespondError(w, http.StatusInternalServerError, "Failed to move automation")
		return
	}
	RespondJSON(w, r, http.StatusOK, moved)
}

func (h *AutomationHandler) globalRunTarget(w http.ResponseWriter, r *http.Request) (int, bool) {
	instanceID, err := strconv.Atoi(r.URL.Query().Get("instanceId"))
	if err != nil || instanceID <= 0 {
		RespondError(w, http.StatusBadRequest, "instanceId is required: the instance to run the Global rule on")
		return 0, false
	}
	if h.instanceStore == nil {
		return instanceID, true
	}
	_, err = h.instanceStore.Get(r.Context(), instanceID)
	if errors.Is(err, models.ErrInstanceNotFound) {
		RespondError(w, http.StatusNotFound, "Instance not found")
		return 0, false
	}
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("automations: failed to get the instance of a Global rule run")
		RespondError(w, http.StatusInternalServerError, "Failed to read the instance")
		return 0, false
	}
	return instanceID, true
}
