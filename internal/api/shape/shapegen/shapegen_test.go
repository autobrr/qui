// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen_test

import (
	"encoding/json/v2"
	"errors"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"

	"github.com/autobrr/qui/internal/api/shape"
	"github.com/autobrr/qui/internal/api/shape/shapegen"
)

type Color string

const (
	ColorRed  Color = "red"
	ColorBlue Color = "blue"
)

type TwoRequired struct {
	A string `json:"a" api:"required"`
	B string `json:"b" api:"required"`
}

type Started struct {
	RunID int64 `json:"runId"`
}

type Input struct {
	Name string `json:"name"`
}

type Output struct {
	Done bool `json:"done"`
}

type SelfEmbedded struct {
	*SelfEmbedded
	Name string `json:"name"`
}

type OnlyBase struct {
	Base `api:"allOf"`
}

type Extended struct {
	Base  `api:"allOf"`
	Extra string `json:"extra"`
}

type Base struct {
	ID int64 `json:"id" format:"int64"`
}

type Node struct {
	Base
	Name     string `json:"name" api:"required" incognito:"torrentName"`
	Color    Color  `json:"color" api:"enum"`
	Parent   *Node  `json:"parent" api:"nullable"`
	Children []Node `json:"children"`
	Raw      []byte `json:"raw"`
	Plain    int    `json:"plain"`
	Key      string `json:"key" api:"writeOnly"`
}

type Own struct{}

func (Own) MarshalJSON() ([]byte, error) { return []byte(`"own"`), nil }

type HoldsOwn struct {
	Own Own `json:"own"`
}

type OwnReader struct {
	Set bool
}

func (o *OwnReader) UnmarshalJSON([]byte) error {
	o.Set = true
	return nil
}

type HoldsOwnReader struct {
	Own OwnReader `json:"own"`
}

type RequiredOmitted struct {
	Note string `json:"note,omitempty" api:"required"`
}

type ListedPlain struct {
	Sort string `json:"sort" api:"enum"`
}

type Noted struct {
	Name string `json:"name"`
}

type KeyWithoutMark struct {
	Key string `json:"key"`
}

func exit(w http.ResponseWriter, _ *http.Request, status int, data any) {
	w.WriteHeader(status)
	_ = json.MarshalWrite(w, data)
}

var tables = shapegen.Tables{ClosedSets: []reflect.Type{reflect.TypeFor[Color]()}}

func sampleRouter(handlers map[string]http.Handler) chi.Router {
	router := chi.NewRouter()
	for path, handler := range handlers {
		router.Method(http.MethodPost, path, handler)
	}
	return router
}

func derive(t *testing.T, tables shapegen.Tables, handlers map[string]http.Handler) *shapegen.Set {
	t.Helper()
	ops, err := shapegen.Routed(sampleRouter(handlers))
	require.NoError(t, err)
	return shapegen.Derive(ops, tables)
}

func echo[B any](w http.ResponseWriter, r *http.Request, io shape.IO[B, B]) {
	body, err := io.Body(r)
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	io.Respond(w, r, http.StatusOK, body)
}

func plain(t *testing.T, schema *shapegen.Schema) string {
	t.Helper()
	out, err := yaml.Marshal(schema.Node())
	require.NoError(t, err)
	return string(out)
}

func TestDerivationRules(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/nodes": shape.Handle(exit, echo[Node])})
	require.NoError(t, set.Err())
	node := set.Shapes()["Node"]
	require.NotNil(t, node)

	for _, row := range []struct {
		name, field, want string
	}{
		{"an embedded struct is flattened", "id", "type: integer\nformat: int64\n"},
		{"a byte slice is a string", "raw", "type: string\n"},
		{"a recursive type points at its own shape", "children", "type: array\nitems:\n    $ref: '#/components/schemas/Node'\n"},
		{"a closed set lists its Go values", "color", "type: string\nenum: [red, blue]\n"},
		{"a can be null mark", "parent", "$ref: '#/components/schemas/Node'\nnullable: true\n"},
		{"a field with neither mark and no omit option is marked with nothing", "plain", "type: integer\n"},
		{"a required mark leaves the field unmarked and lists it at the shape", "name", "type: string\n"},
	} {
		t.Run(row.name, func(t *testing.T) {
			require.Equal(t, row.want, plain(t, node.Property(row.field)))
		})
	}
	t.Run("a required mark", func(t *testing.T) {
		require.Equal(t, []string{"name"}, node.Required)
	})
	t.Run("an Incognito kind", func(t *testing.T) {
		require.Equal(t, "torrentName", node.Property("name").Incognito)
	})
}

func TestSelfEmbeddedStructListsItsFieldsOnce(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/self": shape.Handle(exit, echo[SelfEmbedded])})
	require.NoError(t, set.Err())
	wire, err := json.Marshal(SelfEmbedded{Name: "a"})
	require.NoError(t, err)
	require.JSONEq(t, `{"name":"a"}`, string(wire))
	require.Equal(t, "type: object\nproperties:\n    name:\n        type: string\n", plain(t, set.Shapes()["SelfEmbedded"]))
}

func TestGeneratorStops(t *testing.T) {
	for _, row := range []struct {
		name    string
		tables  shapegen.Tables
		handler http.Handler
		want    string
	}{
		{"a type that writes its own JSON without a stated shape", tables, shape.Handle(exit, echo[HoldsOwn]), "shapegen_test.Own reads or writes its own JSON and states no wire shape"},
		{"a type that reads its own JSON without a stated shape", tables, shape.Handle(exit, echo[HoldsOwnReader]), "shapegen_test.OwnReader reads or writes its own JSON and states no wire shape"},
		{"a table row that names no field", shapegen.Tables{Notes: map[string]map[string]string{"shapegen_test.Noted": {"missing": `desc:"text"`}}}, shape.Handle(exit, echo[Noted]), "shapegen_test.Noted.missing, which names no field"},
		{"a required mark on a field with an omit option", tables, shape.Handle(exit, echo[RequiredOmitted]), "shapegen_test.RequiredOmitted.note: a required field has an omit option"},
		{"a tag for listed values on a type that is no closed set", tables, shape.Handle(exit, echo[ListedPlain]), "shapegen_test.ListedPlain.sort: a field that lists its values has the type string, which is no listed closed set"},
	} {
		t.Run(row.name, func(t *testing.T) {
			set := derive(t, row.tables, map[string]http.Handler{"/api/x": row.handler})
			require.ErrorContains(t, set.Err(), row.want)
		})
	}
}

func description(t *testing.T, schemas string) *shapegen.Description {
	t.Helper()
	doc := "paths: {}\ncomponents:\n  schemas:\n" + schemas + shapegen.RegionMarker + "\n"
	d, err := shapegen.ReadDescription([]byte(doc))
	require.NoError(t, err)
	return d
}

func TestComparisonGoesKeywordByKeyword(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/key": shape.Handle(exit, echo[KeyWithoutMark])})
	require.NoError(t, set.Err())
	written := "    KeyWithoutMark:\n      type: object\n      properties:\n        key:\n          type: string\n          writeOnly: true\n"
	problems := description(t, written).CheckShapes(set, nil)
	require.Len(t, problems, 1)
	require.Contains(t, problems[0], "properties.key.writeOnly: the API description has true, the Go shape has none")
}

func TestComparisonReadsRequiredAsASet(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/two": shape.Handle(exit, echo[TwoRequired])})
	require.NoError(t, set.Err())
	written := "    TwoRequired:\n      type: object\n      required: [b, a]\n      properties:\n        a:\n          type: string\n        b:\n          type: string\n"
	require.Equal(t, []string{"TwoRequired equals its Go shape: delete the hand-written shape, so that the generator writes it"}, description(t, written).CheckShapes(set, nil))
}

func TestComparisonNamesTheListItemThatDiffers(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/extended": shape.Handle(exit, echo[Extended])})
	require.NoError(t, set.Err())
	written := "    Extended:\n      allOf:\n        - $ref: '#/components/schemas/Other'\n        - type: object\n          properties:\n            extra:\n              type: string\n"
	problems := description(t, written).CheckShapes(set, nil)
	require.Len(t, problems, 1)
	require.Contains(t, problems[0], "allOf[0].$ref: the API description has #/components/schemas/Other, the Go shape has #/components/schemas/Base")
}

func TestAllOfWithoutOwnFieldsListsOnlyItsParts(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/only": shape.Handle(exit, echo[OnlyBase])})
	require.NoError(t, set.Err())
	require.Equal(t, "allOf:\n    - $ref: '#/components/schemas/Base'\n", plain(t, set.Shapes()["OnlyBase"]))
}

func TestDeriveTakesEachStatedShape(t *testing.T) {
	start := shape.Handle(exit, func(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, Started]) {
		io.Respond(w, r, http.StatusAccepted, Started{})
	})
	change := shape.Handle(exit, func(w http.ResponseWriter, r *http.Request, io shape.IO[Input, Output]) {
		io.Respond(w, r, http.StatusOK, Output{})
	})
	hidden := shape.Undescribed(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	set := derive(t, tables, map[string]http.Handler{"/api/start": start, "/api/change": change, "/api/hidden": hidden})
	require.NoError(t, set.Err())
	require.ElementsMatch(t, []string{"Input", "Output", "Started"}, slices.Collect(maps.Keys(set.Shapes())))
}

func TestKnownDifferences(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/key": shape.Handle(exit, echo[KeyWithoutMark])})
	differs := "    KeyWithoutMark:\n      type: object\n      properties:\n        other:\n          type: string\n"
	same := "    KeyWithoutMark:\n      type: object\n      properties:\n        key:\n          type: string\n"
	what := []string{
		"properties.key: the API description has none, the Go shape has {type: string}",
		"properties.other: the API description has {type: string}, the Go shape has none",
	}

	t.Run("a shape that differs and has no row fails", func(t *testing.T) {
		problems := description(t, differs).CheckShapes(set, nil)
		require.Len(t, problems, 1)
		require.Contains(t, problems[0], "has no row in the list of known differences")
	})
	t.Run("a row whose shape does not differ fails", func(t *testing.T) {
		problems := description(t, same).CheckShapes(set, []shapegen.KnownDifference{{Shape: "KeyWithoutMark", What: what}})
		require.Equal(t, []string{"KeyWithoutMark no longer differs from its Go shape: delete its row from the list of known differences and its hand-written shape"}, problems)
	})
	t.Run("a row that names the difference holds the hand-written shape", func(t *testing.T) {
		require.Empty(t, description(t, differs).CheckShapes(set, []shapegen.KnownDifference{{Shape: "KeyWithoutMark", What: what}}))
		region, err := shapegen.Region(set, []shapegen.KnownDifference{{Shape: "KeyWithoutMark", What: what}})
		require.NoError(t, err)
		require.Empty(t, region)
	})
}

func send(t *testing.T, handler http.Handler, body string) *httptest.ResponseRecorder {
	t.Helper()
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/", strings.NewReader(body)))
	return resp
}

func TestBodyReaders(t *testing.T) {
	lenient := shape.Handle(exit, echo[Noted])
	require.JSONEq(t, `{"name":"b"}`, send(t, lenient, `{"NAME":"a","name":"b"}`).Body.String())

	exact := shape.Handle(exit, func(w http.ResponseWriter, r *http.Request, io shape.IO[Noted, Noted]) {
		body, err := io.ExactBody(r)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		io.Respond(w, r, http.StatusOK, body)
	})
	require.Equal(t, http.StatusBadRequest, send(t, exact, `{"name":"a","name":"b"}`).Code)
	require.JSONEq(t, `{"name":""}`, send(t, exact, `{"NAME":"a"}`).Body.String())

	errRefused := errors.New("refused")
	strict := shape.Handle(exit, func(w http.ResponseWriter, r *http.Request, entry shape.IO[Noted, Noted]) {
		_, err := entry.StrictBody(r, func(body io.Reader) (Noted, error) {
			raw, _ := io.ReadAll(body)
			return Noted{}, errors.Join(errRefused, errors.New(string(raw)))
		})
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(err.Error()))
	})
	require.Equal(t, "refused\n{\"name\":\"a\"}", send(t, strict, `{"name":"a"}`).Body.String())
}

func TestUndescribedMark(t *testing.T) {
	ops, err := shapegen.Routed(sampleRouter(map[string]http.Handler{
		"/api/hidden": shape.Undescribed(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }),
		"/api/shown":  shape.Handle(exit, echo[Noted]),
	}))
	require.NoError(t, err)
	marks := map[string]bool{}
	for _, op := range ops {
		marks[op.Route] = op.Statement.Undescribed
	}
	require.Equal(t, map[string]bool{"/api/hidden": true, "/api/shown": false}, marks)
}

func TestAnswersFitTheirShape(t *testing.T) {
	set := derive(t, tables, map[string]http.Handler{"/api/nodes": shape.Handle(exit, echo[Node])})
	answer := shape.Statement{Answer: reflect.TypeFor[Node]()}
	for _, row := range []struct {
		name, body string
		fits       bool
	}{
		{"a list that answers null fits", `{"id":1,"name":"a","color":"red","parent":null,"children":null,"plain":2,"key":"k"}`, true},
		{"a field the shape lacks", `{"name":"a","extra":1}`, false},
		{"a value outside the closed set", `{"name":"a","color":"green"}`, false},
		{"null where the Go type cannot be null", `{"name":"a","plain":null}`, false},
		{"a required field left out", `{"id":1,"color":"red"}`, false},
		{"a fraction where the shape is an integer", `{"name":"a","id":1.5}`, false},
		{"a whole number past the int64 range", `{"name":"a","id":9223372036854775808}`, true},
		{"only the required field", `{"name":"a"}`, true},
	} {
		t.Run(row.name, func(t *testing.T) {
			require.Equal(t, row.fits, len(set.Fits(set.Of(answer.Answer), []byte(row.body))) == 0)
		})
	}
}
