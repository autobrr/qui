// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/services/automations"
)

type actionEnumKey struct {
	action    string
	key       string
	inArray   bool
	allowed   []string
	defaultOK bool
}

var actionEnumKeys = []actionEnumKey{
	{action: "exportToInstance", key: "contentLayout", allowed: automations.ContentLayouts},
	{action: "transferToInstance", key: "after", allowed: automations.TransferAfters},
	{action: "transferToInstance", key: "way", allowed: automations.TransferWays},
	{action: "tags", key: "mode", inArray: true, allowed: automations.TagModes},
	{action: "delete", key: "mode", allowed: automations.DeleteModes},
	{action: "shareLimits", key: "shareLimitAction", allowed: automations.ShareLimitActions, defaultOK: true},
	{action: "shareLimits", key: "shareLimitsMode", allowed: automations.ShareLimitsModes, defaultOK: true},
}

func FuzzRuleJSONAcceptsAnActionEnumOnlyWhenListed(f *testing.F) {
	for i, enum := range actionEnumKeys {
		f.Add(uint8(i), "")
		f.Add(uint8(i), "Bogus")
		for _, value := range enum.allowed {
			f.Add(uint8(i), value)
			f.Add(uint8(i), strings.ToUpper(value))
		}
		if enum.defaultOK {
			f.Add(uint8(i), "Default")
			f.Add(uint8(i), "default")
		}
	}
	f.Add(uint8(0), "Create subfolder")
	f.Add(uint8(3), "ful")
	f.Add(uint8(4), "deleteFiles")
	f.Add(uint8(5), "Remov")
	f.Fuzz(func(t *testing.T, which uint8, value string) {
		enum := actionEnumKeys[int(which)%len(actionEnumKeys)]
		value = strings.ToValidUTF8(value, "")

		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		action := `{"` + enum.key + `":` + string(encoded) + `}`
		path := "conditions." + enum.action
		if enum.inArray {
			action = "[" + action + "]"
			path += "[0]"
		}
		body := `{"conditions":{"schemaVersion":"1","` + enum.action + `":` + action + `}}`

		dec := json.NewDecoder(strings.NewReader(body))
		dec.UseNumber()
		var raw any
		if err := dec.Decode(&raw); err != nil {
			t.Fatalf("decode %s: %v", body, err)
		}
		problems := checkJSONShape(nil, "", raw, reflect.TypeFor[AutomationPayload](), nil)

		accepted := value == "" || slices.Contains(enum.allowed, value) || (enum.defaultOK && strings.EqualFold(value, "Default"))
		switch {
		case accepted && len(problems) > 0:
			t.Fatalf("%s rejects %s.%s %q: %v", body, enum.action, enum.key, value, problems)
		case !accepted && (len(problems) != 1 || !strings.HasPrefix(problems[0], path+"."+enum.key+": ")):
			t.Fatalf("%s accepts or misreports %s.%s %q: %v", body, enum.action, enum.key, value, problems)
		}
	})
}
