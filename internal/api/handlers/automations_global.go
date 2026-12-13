// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/automations"
)

type GlobalRule struct {
	*models.Automation
	WillNotRunOn []automations.InstanceSkip `json:"willNotRunOn"`
}

func (h *AutomationHandler) ListGlobal(w http.ResponseWriter, r *http.Request) {
	rules, err := h.store.List(r.Context(), models.GlobalRuleOwner())
	if err != nil {
		log.Error().Err(err).Msg("failed to list Global automations")
		RespondError(w, http.StatusInternalServerError, "Failed to load automations")
		return
	}
	answer := make([]GlobalRule, len(rules))
	var skips [][]automations.InstanceSkip
	if h.service != nil {
		if skips, err = h.service.WhereRulesCannotRun(r.Context(), rules); err != nil {
			log.Error().Err(err).Msg("failed to check where the Global automations run")
			RespondError(w, http.StatusInternalServerError, "Failed to load automations")
			return
		}
	}
	for i, rule := range rules {
		answer[i] = GlobalRule{Automation: rule, WillNotRunOn: []automations.InstanceSkip{}}
		if skips != nil && skips[i] != nil {
			answer[i].WillNotRunOn = skips[i]
		}
	}
	RespondJSON(w, r, http.StatusOK, answer)
}

func (h *AutomationHandler) CreateGlobal(w http.ResponseWriter, r *http.Request) {
	payload, status, msg := h.decodeGlobalPayload(r, nil, true)
	if payload == nil {
		RespondError(w, status, msg)
		return
	}
	rule, err := h.store.Create(r.Context(), payload.toModel(models.GlobalRuleOwner(), 0))
	if errors.Is(err, models.ErrSelectionChanged) {
		RespondError(w, http.StatusBadRequest, "Instance selection changed. Reload the Global rule and try again.")
		return
	}
	if err != nil {
		log.Error().Err(err).Msg("failed to create Global automation")
		RespondError(w, http.StatusInternalServerError, "Failed to create automation")
		return
	}
	RespondJSON(w, r, http.StatusCreated, rule)
}

func (h *AutomationHandler) UpdateGlobal(w http.ResponseWriter, r *http.Request) {
	ruleID, ok := parseRuleID(w, r)
	if !ok {
		return
	}
	existing, err := h.store.Get(r.Context(), models.GlobalRuleOwner(), ruleID)
	if errors.Is(err, sql.ErrNoRows) {
		RespondError(w, http.StatusNotFound, "Automation not found")
		return
	}
	if err != nil {
		log.Error().Err(err).Int("automationID", ruleID).Msg("failed to get Global automation for update")
		RespondError(w, http.StatusInternalServerError, "Failed to update automation")
		return
	}
	payload, status, msg := h.decodeGlobalPayload(r, existing, true)
	if payload == nil {
		RespondError(w, status, msg)
		return
	}
	rule, err := h.store.Update(r.Context(), payload.toModel(models.GlobalRuleOwner(), ruleID))
	if errors.Is(err, models.ErrSelectionChanged) {
		RespondError(w, http.StatusBadRequest, "Instance selection changed. Reload the Global rule and try again.")
		return
	}
	if errors.Is(err, sql.ErrNoRows) {
		RespondError(w, http.StatusNotFound, "Automation not found")
		return
	}
	if err != nil {
		log.Error().Err(err).Int("automationID", ruleID).Msg("failed to update Global automation")
		RespondError(w, http.StatusInternalServerError, "Failed to update automation")
		return
	}
	RespondJSON(w, r, http.StatusOK, rule)
}

func (h *AutomationHandler) DeleteGlobal(w http.ResponseWriter, r *http.Request) {
	ruleID, ok := parseRuleID(w, r)
	if !ok {
		return
	}
	err := h.store.Delete(r.Context(), models.GlobalRuleOwner(), ruleID)
	if errors.Is(err, sql.ErrNoRows) {
		RespondError(w, http.StatusNotFound, "Automation not found")
		return
	}
	if err != nil {
		log.Error().Err(err).Int("automationID", ruleID).Msg("failed to delete Global automation")
		RespondError(w, http.StatusInternalServerError, "Failed to delete automation")
		return
	}
	RespondJSON(w, r, http.StatusNoContent, nil)
}

func (h *AutomationHandler) decodeGlobalPayload(r *http.Request, stored *models.Automation, saves bool) (*AutomationPayload, int, string) {
	payload, err := decodeAutomationPayload(r.Body, models.GlobalRuleOwner(), nil, stored, saves)
	if err != nil {
		log.Warn().Err(err).Msg("automations: invalid Global rule payload")
		return nil, http.StatusBadRequest, err.Error()
	}
	if status, msg := h.checkSelection(r, payload, models.GlobalRuleOwner(), stored, saves); status != 0 {
		return nil, status, msg
	}
	if status, message := h.checkProgram(r, payload.Conditions); status != 0 {
		return nil, status, message
	}
	return payload, 0, ""
}

func parseRuleID(w http.ResponseWriter, r *http.Request) (int, bool) {
	ruleID, err := strconv.Atoi(chi.URLParam(r, "ruleID"))
	if err != nil || ruleID <= 0 {
		RespondError(w, http.StatusBadRequest, "Invalid automation ID")
		return 0, false
	}
	return ruleID, true
}

type GlobalInstance struct {
	InstanceID int    `json:"instanceId"`
	Key        string `json:"key"`
	Name       string `json:"name"`
	Active     bool   `json:"isActive"`
}

func (h *AutomationHandler) GlobalInstances(w http.ResponseWriter, r *http.Request) {
	instances, err := h.instanceStore.List(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("automations: failed to list instances for Global rules")
		RespondError(w, http.StatusInternalServerError, "Failed to list instances")
		return
	}
	choices := make([]GlobalInstance, 0, len(instances))
	for _, instance := range instances {
		choices = append(choices, GlobalInstance{InstanceID: instance.ID, Key: instance.SelectionKey, Name: instance.Name, Active: instance.IsActive})
	}
	RespondJSON(w, r, http.StatusOK, choices)
}

func (h *AutomationHandler) checkSelection(r *http.Request, payload *AutomationPayload, owner models.RuleOwner, stored *models.Automation, save bool) (int, string) {
	if payload.InstanceSelection.Mode == "" && (stored == nil || stored.InstanceSelection.Mode == "") {
		return 0, ""
	}
	rule := payload.toModel(owner, 0)
	if err := h.service.ResolveSelection(r.Context(), rule, stored, save); err != nil {
		if refusal, ok := errors.AsType[*automations.RuleError](err); ok {
			return http.StatusBadRequest, refusal.Error()
		}
		log.Error().Err(err).Msg("automations: failed to read selected instances")
		return http.StatusInternalServerError, "Failed to read the selected instances"
	}
	if payload.InstanceSelection.Mode != "" {
		payload.InstanceSelection = rule.InstanceSelection
	}
	return 0, ""
}
