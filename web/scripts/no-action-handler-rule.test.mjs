import assert from "node:assert/strict"
import { it } from "node:test"
import path from "node:path"
import { ESLint } from "eslint"
import config from "../eslint.config.js"

const eslint = new ESLint({
  cwd: path.resolve(import.meta.dirname, ".."),
  overrideConfigFile: true,
  overrideConfig: config.filter(block => !block.languageOptions?.parserOptions?.projectService),
})

async function reports(file, code) {
  const [result] = await eslint.lintText(code, { filePath: `src/components/torrents/${file}.tsx` })
  assert.equal(result.fatalErrorCount, 0)
  return result.messages.filter(message => message.ruleId === "qui/no-action-handler")
}

it("keeps click handlers out of desktop action surfaces", async () => {
  for (const [file, code] of [
    ["TorrentContextMenu", "<ContextMenuItem onClick={run} />"],
    ["QueueSubmenu", "<MenuItem onSelect={() => run()} />"],
    ["TorrentManagementBar", "<Button onClick={run} />"],
  ]) {
    const messages = await reports(file, code)
    assert.equal(messages.length, 1, file)
    assert.match(messages[0].message, /CommandEntry/)
    assert.match(messages[0].message, /UserDataEntry/)
  }
})

it("allows menu triggers and the two entry components, and stays local to the surfaces", async () => {
  const view = `<>
    <DropdownMenuTrigger asChild><Button disabled={busy} /></DropdownMenuTrigger>
    <CommandEntry id="torrent.pause" commands={commands} />
    <UserDataEntry kind="category" value="" onPick={pick} />
  </>`
  assert.deepEqual(await reports("TorrentManagementBar", view), [])
  assert.deepEqual(await reports("CommandEntry", "<Button onClick={run} />"), [])
})

it("catches DOM, aliased and namespaced controls and handlers hidden in spreads", async () => {
  for (const code of [
    "<button onClick={run} />",
    "import { Button as Action } from '@/components/ui/button'; function Bar() { return <Action onClick={run} /> }",
    "<Menu.Item onSelect={run} />",
    "<DropdownMenuItem {...props} />",
    "<ContextMenuCheckboxItem onCheckedChange={run} />",
  ]) {
    assert.equal((await reports("TorrentManagementBar", code)).length, 1, code)
  }
})
