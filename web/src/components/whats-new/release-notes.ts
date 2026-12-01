/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { Heading, List, ListItem, Nodes, RootContent } from "mdast"
import { fromMarkdown } from "mdast-util-from-markdown"

export type NoteTone = "notice" | "plain"

export interface Highlight {
  title: string
  markdown: string
}

export interface NoteSection {
  title: string
  tone: NoteTone
  markdown: string
  highlights?: Highlight[]
  afterHighlights?: string
}

export type ChangeKind = "breaking" | "features" | "fixes" | "improvements"

export interface Change {
  scope: string
  summary: string
  pr?: number
  authors: string[]
}

export interface ChangeGroup {
  kind: ChangeKind
  changes: Change[]
}

export interface ReleaseNotes {
  sections: NoteSection[]
  groups: ChangeGroup[]
  contributors: string[]
}

const skippedSections = new Set(["changelog", "docker images", "what to do next?"])
const changeKinds: Record<string, { kind: ChangeKind; types?: Set<string> }> = {
  "breaking changes": { kind: "breaking" },
  "new features": { kind: "features" },
  "bug fixes": { kind: "fixes" },
  "other changes": { kind: "improvements", types: new Set(["perf", "security"]) },
}
const noticeTitle = /breaking|security/i
const internalScopes = new Set(["actions", "bench", "build", "ci", "docs", "goreleaser", "lint", "make", "makefile", "qbtstub", "ratchet", "release", "scripts", "sshtest", "test", "testdb", "tests", "triage", "workflow"])
const changeLine = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.+?)(?:\s+\((?:#(\d+)|[0-9a-f]{7,40})\))?(?:\s+\((@[^)]+)\))?$/

function slice(body: string, nodes: RootContent[]): string {
  const start = nodes[0]?.position?.start.offset
  const end = nodes.at(-1)?.position?.end.offset
  return start === undefined || end === undefined ? "" : body.slice(start, end).trim()
}

function headingText(body: string, heading: Heading): string {
  return slice(body, heading.children).replace(/[*_`]/g, "").trim()
}

function definitionsOf(body: string, node: Nodes): string[] {
  if (node.type === "definition") return [slice(body, [node])]
  return "children" in node ? node.children.flatMap(child => definitionsOf(body, child)) : []
}

function dedent(body: string, node: RootContent): string {
  const text = slice(body, [node])
  const indent = (node.position?.start.column ?? 1) - 1
  return indent === 0 ? text : text.replace(new RegExp(`\n {0,${indent}}`, "g"), "\n")
}

function parseHighlight(body: string, item: ListItem): Highlight | undefined {
  const [first, ...rest] = item.children
  const lead = first?.type === "paragraph" ? first.children[0] : undefined
  const leadEnd = lead?.position?.end.offset
  const firstEnd = first?.position?.end.offset
  if (lead?.type !== "strong" || leadEnd === undefined || firstEnd === undefined) return undefined
  const title = slice(body, lead.children).replace(/[.:]\s*$/, "")
  const parts = [body.slice(leadEnd, firstEnd).trim(), ...rest.map(node => dedent(body, node))]
  return { title, markdown: parts.filter(Boolean).join("\n\n") }
}

function parseHighlights(body: string, nodes: RootContent[]): { highlights: Highlight[]; after: string } | undefined {
  const [list, ...after] = nodes
  if (list?.type !== "list" || after.some(node => node.type !== "paragraph")) return undefined
  const highlights = list.children.map(item => parseHighlight(body, item))
  if (!highlights.every((highlight): highlight is Highlight => highlight !== undefined)) return undefined
  return { highlights, after: slice(body, after) }
}

function parseChanges(body: string, lists: List[], types?: Set<string>): Change[] {
  return lists.flatMap(list => list.children).flatMap((item): Change[] => {
    const line = slice(body, item.children)
    const match = changeLine.exec(line)
    if (types && !types.has(match?.[1] ?? "")) return []
    if (!match) return [{ scope: "", summary: line, authors: [] }]
    const [, , scope = "", summary, pr, authors = ""] = match
    return [{
      scope: scope.toLowerCase(),
      summary: summary.charAt(0).toUpperCase() + summary.slice(1),
      pr: pr ? Number(pr) : undefined,
      authors: Array.from(authors.matchAll(/@([\w-]+(?:\[bot\])?)/g), handle => handle[1]),
    }]
  })
}

export function parseReleaseNotes(body: string): ReleaseNotes {
  const sections: NoteSection[] = []
  const groups: ChangeGroup[] = []
  let current: { heading: Heading; nodes: RootContent[] } | undefined
  const root = fromMarkdown(body)
  const definitions = definitionsOf(body, root).join("\n")
  const withDefinitions = (markdown: string) => definitions ? `${markdown}\n\n${definitions}` : markdown

  const flush = () => {
    if (!current) return
    const title = headingText(body, current.heading)
    const key = title.toLowerCase()
    if (current.heading.depth === 3) {
      const group = changeKinds[key]
      const lists = current.nodes.filter((node): node is List => node.type === "list")
      const changes = group ? parseChanges(body, lists, group.types).filter(change => group.kind === "breaking" || !internalScopes.has(change.scope)) : []
      if (group && changes.length > 0) groups.push({ kind: group.kind, changes })
    } else if (!skippedSections.has(key)) {
      const nodes = current.nodes.filter(node => node.type !== "html")
      const markdown = slice(body, nodes)
      if (markdown) {
        const parsed = parseHighlights(body, nodes)
        const highlights = parsed?.highlights.map(highlight => ({ ...highlight, markdown: withDefinitions(highlight.markdown) }))
        const afterHighlights = parsed?.after ? withDefinitions(parsed.after) : undefined
        sections.push({ title, tone: noticeTitle.test(title) ? "notice" : "plain", markdown: withDefinitions(markdown), highlights, afterHighlights })
      }
    }
  }

  for (const node of root.children) {
    if (node.type === "heading" && node.depth <= 3) {
      flush()
      current = { heading: node, nodes: [] }
    } else {
      current?.nodes.push(node)
    }
  }
  flush()

  const contributors = [...new Set(groups.flatMap(group => group.changes.flatMap(change => change.authors)))]
    .filter(author => !author.endsWith("[bot]") && author !== "dependabot")

  return { sections, groups, contributors }
}

export function groupChanges(changes: Change[], areaOf: (scope: string) => string, lastArea: string): [string, Change[]][] {
  const byArea = new Map<string, Change[]>()
  for (const change of changes) {
    const area = areaOf(change.scope)
    byArea.set(area, [...byArea.get(area) ?? [], change])
  }
  return [...byArea.entries()].sort(([a], [b]) => Number(a === lastArea) - Number(b === lastArea) || a.localeCompare(b))
}

function collectImages(node: Nodes, urls: string[]) {
  if (node.type === "image") urls.push(node.url)
  if ("children" in node) for (const child of node.children) collectImages(child, urls)
}

export function releaseImageUrls(body: string): string[] {
  const urls: string[] = []
  collectImages(fromMarkdown(body), urls)
  return urls
}
