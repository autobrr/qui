/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { preloadReleaseImages } from "./preload"
import { InlineMarkdown, ReleaseMarkdown } from "./ReleaseMarkdown"
import { parseReleaseNotes } from "./release-notes"

describe("ReleaseMarkdown", () => {
  it("shows the same image element when the notes open again, so the browser does not download it again", () => {
    const markdown = "![Search page](https://example.invalid/search.png)"
    render(<ReleaseMarkdown markdown={markdown} />)
    const first = screen.getByAltText("Search page")
    cleanup()

    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Search page")).toBe(first)
  })

  it("tries an image again when the notes open again after it failed to load", () => {
    const markdown = "![Dir Scan page](https://example.invalid/dirscan.png)"
    render(<ReleaseMarkdown markdown={markdown} />)
    const failed = screen.getByAltText("Dir Scan page")
    fireEvent.error(failed)
    cleanup()

    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Dir Scan page")).not.toBe(failed)
  })

  it("shows an image in each spot when two spots use the same image", () => {
    const markdown = "![Before](https://example.invalid/shared.png)\n\n![After](https://example.invalid/shared.png)"
    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Before").getAttribute("src")).toBe("https://example.invalid/shared.png")
    expect(screen.getByAltText("After").getAttribute("src")).toBe("https://example.invalid/shared.png")
  })

  it("keeps the first spot on the preloaded image when two spots use the same image", () => {
    const markdown = "![Before](https://example.invalid/kept.png)\n\n![After](https://example.invalid/kept.png)"
    render(<ReleaseMarkdown markdown="![Before](https://example.invalid/kept.png)" />)
    const preloaded = screen.getByAltText("Before")
    cleanup()

    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Before")).toBe(preloaded)
  })

  it("lets go of an image that newer notes no longer show", () => {
    const markdown = "![Old page](https://example.invalid/old.png)"
    render(<ReleaseMarkdown markdown={markdown} />)
    const old = screen.getByAltText("Old page")
    cleanup()

    preloadReleaseImages("![New page](https://example.invalid/new.png)")
    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Old page")).not.toBe(old)
  })

  it("keeps an image that edited notes still show", () => {
    const markdown = "![Rules page](https://example.invalid/rules.png)"
    render(<ReleaseMarkdown markdown={markdown} />)
    const kept = screen.getByAltText("Rules page")
    cleanup()

    preloadReleaseImages(`${markdown}\n\nFixed a typo.`)
    render(<ReleaseMarkdown markdown={markdown} />)
    expect(screen.getByAltText("Rules page")).toBe(kept)
  })

  it("shows quoted text", () => {
    render(<ReleaseMarkdown markdown={"> [!WARNING]\n> Back up the database before you update."} />)
    expect(screen.getByText(/Back up the database before you update\./).closest("blockquote")).not.toBeNull()
  })

  it("shows the text of a reference link and links it to its definition", () => {
    const { container } = render(<ReleaseMarkdown markdown={"Read [the migration guide][guide].\n\n[guide]: https://example.invalid/guide"} />)
    expect(container.textContent).toBe("Read the migration guide.")
    expect(screen.getByRole("link", { name: "the migration guide" }).getAttribute("href")).toBe("https://example.invalid/guide")
  })

  it("links a reference to the first definition of its label", () => {
    render(<ReleaseMarkdown markdown={"See [the guide].\n\n[the guide]: https://example.invalid/first\n[The Guide]: https://example.invalid/second"} />)
    expect(screen.getByRole("link", { name: "the guide" }).getAttribute("href")).toBe("https://example.invalid/first")
  })

  it("shows a reference image whose definition sits in a list item", () => {
    render(<ReleaseMarkdown markdown={"- **Rules.** ![Rules page][rules]\n\n  [rules]: https://example.invalid/rules-reference.png"} />)
    expect(screen.getByAltText("Rules page").getAttribute("src")).toBe("https://example.invalid/rules-reference.png")
  })

  it("resolves a reference in a section against a definition in another section of the release notes", () => {
    const { sections: [highlights, breaking] } = parseReleaseNotes([
      "## Highlights\n\n- **Rules.** ![Screenshot][screen]\n\n  [guide]: https://example.invalid/guide",
      "## Breaking changes\n\nRead [the migration guide][guide].",
      "### Bug Fixes\n\n* fix: keep the window open (#13) (@carol)",
      "[screen]: https://example.invalid/screen.png",
    ].join("\n\n"))
    render(<><ReleaseMarkdown markdown={highlights.highlights?.[0]?.markdown ?? ""} /><ReleaseMarkdown markdown={breaking.markdown} /></>)
    expect(screen.getByAltText("Screenshot").getAttribute("src")).toBe("https://example.invalid/screen.png")
    expect(screen.getByRole("link", { name: "the migration guide" }).getAttribute("href")).toBe("https://example.invalid/guide")
  })

  it("links a bare URL without the period after it", () => {
    render(<ReleaseMarkdown markdown="Pick a theme from https://example.invalid/themes." />)
    expect(screen.getByRole("link", { name: "https://example.invalid/themes" }).getAttribute("href")).toBe("https://example.invalid/themes")
  })

  it("never renders a javascript: link", () => {
    render(<ReleaseMarkdown markdown="[Open](javascript:alert(1))" />)
    expect(screen.getByText("Open").closest("a")?.getAttribute("href")).not.toMatch(/^javascript:alert/)
  })
})

describe("InlineMarkdown", () => {
  it("shows an HTML tag in a change line as text", () => {
    const { container } = render(<InlineMarkdown markdown={"Name every browser tab \"<page> | qui\""} />)
    expect(container.textContent).toBe("Name every browser tab \"<page> | qui\"")
  })
})
