// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shape

import (
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"io"
	"net/http"
	"reflect"
)

type Exit func(w http.ResponseWriter, r *http.Request, status int, data any)

type None struct{}

type IO[B, A any] struct {
	exit Exit
}

func (e IO[B, A]) Respond(w http.ResponseWriter, r *http.Request, status int, answer A) {
	e.exit(w, r, status, answer)
}

func (IO[B, A]) Body(r *http.Request) (B, error) {
	var body B
	err := json.NewDecoder(r.Body).Decode(&body)
	return body, err
}

func (IO[B, A]) ExactBody(r *http.Request) (B, error) {
	var body B
	err := jsonv2.UnmarshalRead(r.Body, &body)
	return body, err
}

func (IO[B, A]) StrictBody(r *http.Request, decode func(io.Reader) (B, error)) (B, error) {
	return decode(r.Body)
}

type Statement struct {
	Body        reflect.Type
	Answer      reflect.Type
	Undescribed bool
}

type stated interface {
	Statement() Statement
}

type operation[B, A any] struct {
	handle func(http.ResponseWriter, *http.Request, IO[B, A])
	entry  IO[B, A]
}

func (o operation[B, A]) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	o.handle(w, r, o.entry)
}

func (operation[B, A]) Statement() Statement {
	statement := Statement{Answer: reflect.TypeFor[A]()}
	if body := reflect.TypeFor[B](); body != reflect.TypeFor[None]() {
		statement.Body = body
	}
	return statement
}

func Handle[B, A any](exit Exit, handle func(http.ResponseWriter, *http.Request, IO[B, A])) http.Handler {
	return operation[B, A]{handle: handle, entry: IO[B, A]{exit: exit}}
}

type undescribed struct {
	http.HandlerFunc
}

func (undescribed) Statement() Statement {
	return Statement{Undescribed: true}
}

func Undescribed(handler http.HandlerFunc) http.Handler {
	return undescribed{handler}
}

func StatementOf(handler http.Handler) (Statement, bool) {
	s, ok := handler.(stated)
	if !ok {
		return Statement{}, false
	}
	return s.Statement(), true
}
