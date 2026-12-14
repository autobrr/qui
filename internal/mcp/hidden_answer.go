// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const commentName = "comment"

var anyJSON = json.JoinOptions(jsontext.AllowDuplicateNames(true), jsontext.AllowInvalidUTF8(true))

var errSeveralValues = errors.New("more than one JSON value")

func (s standIns) middleware() sdk.Middleware {
	return func(next sdk.MethodHandler) sdk.MethodHandler {
		return func(ctx context.Context, method string, req sdk.Request) (sdk.Result, error) {
			call, isCall := req.(*sdk.CallToolRequest)
			if !isCall {
				return next(ctx, method, req)
			}
			if len(call.Params.Arguments) > 0 {
				arguments, err := rewriteStrings(call.Params.Arguments, false, func(at *jsontext.Decoder, text string) (string, error) {
					return s.restoreArgument(call.Params.Name, at, text)
				})
				if err != nil {
					refused := &sdk.CallToolResult{}
					refused.SetError(errors.New(s.hideText(err.Error())))
					return refused, nil
				}
				call.Params.Arguments = arguments
			}
			result, err := next(ctx, method, req)
			if err != nil {
				return nil, s.hideError(err)
			}
			answer, isAnswer := result.(*sdk.CallToolResult)
			if !isAnswer {
				return nil, fmt.Errorf("%s answered with %T, which qui does not pass on to an MCP client", call.Params.Name, result)
			}
			if err := s.hideResult(answer); err != nil {
				return nil, fmt.Errorf("%s: %w", call.Params.Name, err)
			}
			return answer, nil
		}
	}
}

func (s standIns) hideResult(answer *sdk.CallToolResult) error {
	var structured, hidden []byte
	if answer.StructuredContent != nil {
		var err error
		if structured, err = json.Marshal(answer.StructuredContent); err != nil {
			return err
		}
		if hidden, err = s.hideJSON(structured); err != nil {
			return err
		}
		answer.StructuredContent = jsontext.Value(hidden)
	}
	for _, content := range answer.Content {
		text, isText := content.(*sdk.TextContent)
		switch {
		case !isText:
			return fmt.Errorf("the tool answered with %T, which qui does not pass on to an MCP client", content)
		case hidden != nil && text.Text == string(structured):
			text.Text = string(hidden)
		default:
			text.Text = s.hideAnswer(text.Text)
		}
	}
	return nil
}

func (s standIns) hideError(err error) error {
	if wire, isWire := errors.AsType[*jsonrpc.Error](err); isWire {
		hidden := *wire
		hidden.Message = s.hideText(wire.Message)
		if len(wire.Data) > 0 {
			hidden.Data, _ = s.hideJSON(wire.Data)
		}
		return &hidden
	}
	if hidden := s.hideText(err.Error()); hidden != err.Error() {
		return errors.New(hidden)
	}
	return err
}

func (s standIns) hideAnswer(text string) string {
	if hidden, err := s.hideJSON([]byte(text)); err == nil {
		return string(hidden)
	}
	return s.hideText(text)
}

func (s standIns) hideJSON(raw []byte) ([]byte, error) {
	return rewriteStrings(raw, true, func(_ *jsontext.Decoder, text string) (string, error) { return s.hideText(text), nil })
}

func rewriteStrings(raw []byte, emptyComments bool, rewrite func(at *jsontext.Decoder, text string) (string, error)) ([]byte, error) {
	in := jsontext.NewDecoder(bytes.NewReader(raw), anyJSON)
	var written bytes.Buffer
	written.Grow(len(raw))
	out := jsontext.NewEncoder(&written, anyJSON)
	comment, whole := false, false
	for {
		token, err := in.ReadToken()
		switch {
		case errors.Is(err, io.EOF) && whole:
			return bytes.TrimSuffix(written.Bytes(), []byte("\n")), nil
		case errors.Is(err, io.EOF):
			return nil, io.ErrUnexpectedEOF
		case err != nil:
			return nil, err
		case whole:
			return nil, errSeveralValues
		}
		if token.Kind() != '"' {
			comment = false
		} else {
			text := token.String()
			parent, length := in.StackIndex(in.StackDepth())
			switch {
			case parent == '{' && length%2 == 1:
				comment = emptyComments && strings.EqualFold(text, commentName)
			case comment:
				text, comment = "", false
			}
			if text, err = rewrite(in, text); err != nil {
				return nil, err
			}
			token = jsontext.String(text)
		}
		if err := out.WriteToken(token); err != nil {
			return nil, err
		}
		whole = in.StackDepth() == 0
	}
}
