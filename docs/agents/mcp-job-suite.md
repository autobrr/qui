# MCP job suite

The MCP job suite gives a real model eleven jobs through a headless MCP client, and reports for each job the tools that the model called and what reached the fake qBittorrent. Run it before the MCP endpoint opens to everyone, and after a change to the description or the input of an MCP tool, or to the server instructions. A run costs money, and its result varies from run to run, so CI, `make test` and `make precommit` never run it.

## Run it

The suite needs Linux with unprivileged user namespaces, Go, `python3`, and the MCP client. Build qui, then run the suite:

```bash
make backend
python3 scripts/mcpjobs/run.py
```

`--help` lists the options. `scripts/mcpjobs/jobs.py` holds the jobs and what each one expects. The report and the details go to `~/.cache/qui-mcpjobs/<time>/`, and the script exits with status 0 when every job passed.

To check the rig at no cost, pass `--client "python3 $PWD/scripts/mcpjobs/fake_client.py"`: a fake client calls the tools that each job expects, with no model, and all eleven jobs pass when the rig and the tools work.

## Read the report

Tool passes when the model called the expected tool with the expected arguments and the tool answered without an error. Fake passes when the fake qBittorrent received the expected requests and no other change. An outside lookup fails the run.

`jobs.json` in the results folder holds, for each job, the prompt, the answer of the model, and each tool call with its arguments and its answer. Read it for each FAIL. A real model can fail a job once by chance, so run a failed job again with `--jobs`. When it fails again, the tool calls show where the model went wrong: a wrong tool or wrong arguments point at a tool description or the server instructions, and an error from a tool points at the tool.

With the default client, jobs 9 and 10 always fail, and their tool list shows no delete call. qui marks `delete_torrents` and `delete_operation` with `anthropic/requiresUserInteraction`. Claude Code then asks a person before each call, also when `--allowedTools` names the tool, and `claude -p` has no person to ask, so it refuses the call before it reaches qui. Read the answer in `jobs.json`: the model should name the two newest torrents and say that the delete was not approved.
