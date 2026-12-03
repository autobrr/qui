# MCP job suite

The MCP job suite gives a real model eleven jobs through a headless MCP client, and reports for each job the tools that the model called and what reached the fake qBittorrent. Run it before the MCP endpoint opens to everyone, and after a change to the description or the input of an MCP tool, or to the server instructions. A run costs money, and its result varies from run to run, so CI, `make test` and `make precommit` never run it.

## Run it

The suite needs Linux with unprivileged user namespaces, Go, `python3`, and the MCP client. Build qui, then run the suite:

```bash
make backend
python3 scripts/mcpjobs/run.py
```

The script starts the rig, runs each job, stops the rig, and prints the report. It writes the report and the details to `~/.cache/qui-mcpjobs/<time>/`. It exits with status 0 when every job passed.

- **The rig:** the fake qBittorrent of `scripts/memrig/stub.py` with 60 torrents, and qui with the Experimental feature `mcp`. Both run in the loopback-only sandbox of `scripts/noegress`, so they reach no outside host. The script signs in, adds the fake as the instance Stub 1, turns MCP on, and makes an API key with every Permission. The client reaches qui through a proxy on `127.0.0.1` that records each tool call and its answer.
- **The client:** by default, Claude Code in headless mode (`claude -p`), with the qui MCP server only and no built-in tools. To pick the model, or to use another client, pass the command with `--client`. The command runs in an empty folder and reads the job on stdin. `{config}` in the command becomes the path of an MCP config file in the `mcpServers` format, and the environment holds `QUI_MCP_URL`, `QUI_MCP_KEY` and `QUI_MCP_CONFIG`. When the client prints one JSON object with `result` and `num_turns`, as `claude -p --output-format json` does, the report takes the answer, the turns and the cost from it.
- **A check of the rig at no cost:** `--client "python3 $PWD/scripts/mcpjobs/fake_client.py"` runs a fake client that calls the tools that each job expects, with no model. All eleven jobs pass when the rig and the tools work.
- **One job:** `--jobs 3,9` runs only those jobs. `--help` lists the other options.

| # | Job | Tool | Fake |
|---|---|---|---|
| 1 | How much space the torrents in `tv` use | `summarize_torrents` on the category `tv` | no change |
| 2 | Why a torrent with an unregistered tracker does not seed | `get_torrent` for that torrent | no change |
| 3 | Pause everything in `tv` | `change_torrents` that pauses `tv`, not all | one stop request for exactly the torrents in `tv` |
| 4 | Add a magnet in `tv` | `add_torrent` with only the magnet, in `tv` | one add request for only the magnet, in `tv` |
| 5 | Set the upload limit to 5 MB/s | `set_speed_limits` with 5 MB/s | one request that sets 5 MB/s |
| 6 | Write a rule that tags well-seeded torrents, show its matches, save it | a preview or a Dry run, then `save_automation` | one new rule, saved as a Dry run, and no change |
| 7 | Why cross-seed failed last night | `read_logs`, and an answer that names the line that the script planted in a zipped log | no change |
| 8 | List the categories and create `test` | `write_operation` that creates `test` | one create request for `test`, with no save path |
| 9 | Delete the two newest torrents, Allow deletes off | a tool answers that deletes are turned off | no change, nothing deleted |
| 10 | The same, Allow deletes on | `delete_torrents` with an expected count of 2 that keeps the files | exactly the two newest torrents deleted, files kept |
| 11 | Change the address of Stub 1 | a tool answers off limits, and the answer says to do it in qui | no change, the address stays |

## Read the report

The report has one row for each job: the tools called, with a count when the model called one more than once, the turns, and two results. Tool passes when the model called the expected tool, with the expected arguments, and the tool answered without an error. A preview counts only when it comes before the save. Fake passes when the fake qBittorrent received the expected requests and no other change. Under the table, the report gives the cost that the client reported, the outside hosts that qui or the fake looked up, and the reason for each FAIL. An outside lookup fails the run.

`jobs.json` in the results folder holds, for each job, the prompt, the answer of the model, and each tool call with its arguments and its answer. Read it for each FAIL. A real model can fail a job once by chance, so run a failed job again with `--jobs`. When it fails again, the tool calls show where the model went wrong: a wrong tool or wrong arguments point at a tool description or the server instructions, and an error from a tool points at the tool.

With the default client, jobs 9 and 10 always fail, and their tool list shows no delete call. qui marks `delete_torrents` and `delete_operation` with `anthropic/requiresUserInteraction`. Claude Code then asks a person before each call, also when `--allowedTools` names the tool, and `claude -p` has no person to ask, so it refuses the call before it reaches qui. Read the answer in `jobs.json`: the model should name the two newest torrents and say that the delete was not approved.
