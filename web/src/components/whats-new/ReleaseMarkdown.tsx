/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { RootContent } from "mdast"
import { fromMarkdown } from "mdast-util-from-markdown"
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal"
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal"
import { Fragment, useCallback, useMemo, type ReactNode } from "react"
import { showReleaseImage } from "./preload"

const parseOptions = { extensions: [gfmAutolinkLiteral()], mdastExtensions: [gfmAutolinkLiteralFromMarkdown()] }

function parseMarkdown(markdown: string): RootContent[] {
  return fromMarkdown(markdown, parseOptions).children
}

function ReleaseLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground">
      {children}
    </a>
  )
}

function ReleaseImage({ url, alt }: { url: string; alt: string }) {
  const attach = useCallback((link: HTMLAnchorElement | null) => {
    if (link) showReleaseImage(link, url, alt)
  }, [url, alt])
  return <a ref={attach} href={url} target="_blank" rel="noopener noreferrer" className="block" />
}

function renderNodes(nodes: RootContent[]): ReactNode {
  return nodes.map((node, index) => <Fragment key={index}>{renderNode(node)}</Fragment>)
}

function renderNode(node: RootContent): ReactNode {
  switch (node.type) {
    case "text":
    case "html":
      return node.value
    case "inlineCode":
      return <code className="rounded bg-muted px-1 py-0.5 font-mono text-13 text-foreground">{node.value}</code>
    case "code":
      return <pre className="overflow-x-auto rounded bg-muted p-3 font-mono text-13 text-foreground">{node.value}</pre>
    case "strong":
      return <strong className="font-semibold text-foreground">{renderNodes(node.children)}</strong>
    case "emphasis":
      return <em>{renderNodes(node.children)}</em>
    case "break":
      return <br />
    case "link":
      return <ReleaseLink href={node.url}>{renderNodes(node.children)}</ReleaseLink>
    case "image":
      return <ReleaseImage url={node.url} alt={node.alt ?? ""} />
    case "paragraph":
      return <p className="leading-relaxed">{renderNodes(node.children)}</p>
    case "heading":
      return <p className="font-semibold text-foreground">{renderNodes(node.children)}</p>
    case "list": {
      const items = node.children.map((item, index) => <li key={index} className="flex flex-col gap-3">{renderNodes(item.children)}</li>)
      return node.ordered
        ? <ol className="flex list-decimal flex-col gap-2 pl-5">{items}</ol>
        : <ul className="flex flex-col gap-3">{items}</ul>
    }
    case "blockquote":
      return <blockquote className="flex flex-col gap-3 border-l-2 border-border pl-3">{renderNodes(node.children)}</blockquote>
    case "thematicBreak":
      return <hr className="border-border" />
    default:
      return null
  }
}

export function ReleaseMarkdown({ markdown }: { markdown: string }) {
  const nodes = useMemo(() => parseMarkdown(markdown), [markdown])
  return <div className="flex flex-col gap-3 text-sm text-muted-foreground">{renderNodes(nodes)}</div>
}

export function InlineMarkdown({ markdown }: { markdown: string }) {
  const nodes = useMemo(() => parseMarkdown(markdown).flatMap(node => node.type === "paragraph" ? node.children : [node]), [markdown])
  return renderNodes(nodes)
}
