# Try the Cerberus MCP server from an agent client

An owner guide for one experiment: connect an agent client you already use
(Claude Code or Claude Desktop) to the read-only Cerberus MCP server, ask it
about past runs, and write down what a future investigator console is missing.

## Read this first

- **Tool results go to the model your client uses.** Everything a tool returns
  becomes part of the conversation. How it is sent, stored and retained is that
  client's data handling, not Cerberus's. The client also sends its own context
  (your questions, and possibly instruction files, memory and folder paths).
- **The server makes no AWS call and adds no Cerberus spend.** It reads the
  committed run records in `observability/scale/runs`. It has no network
  endpoint: your client starts it as a child process and talks to it over stdin
  and stdout ([ADR 0025](adr/0025-ai-operations-agents.md), decision 4). The
  `--aws` flag is not built yet and exits with code 2.
- **The model is not free.** It runs on your client's plan or API key. If your
  client is set up to use Amazon Bedrock or another cloud provider, those model
  calls are billed to that account. Check this before you start.
- **This is not a sandbox.** Cerberus controls only what its own tools return.
  It cannot limit anything else the client can do.

## What not to enable

- No shell, terminal or code execution tool.
- No file write or edit tool.
- No other MCP server or connector, and no web access, during the test.
- Do not point a client that has shell access at this server and expect
  isolation. That client can read the repository, your files and your cloud
  credentials without going through Cerberus.

## Steps

### 1. Check that the server runs

You need [uv](https://docs.astral.sh/uv/) and a clone of this repository. From
the repository root:

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | make -s mcp
```

One line of JSON that lists nine tools means it works. The first run may
download Python 3.12. `make mcp` on its own waits silently for JSON lines; stop
it with Ctrl-D.

In the steps below, replace `/absolute/path/to/cerberus-platform` with the
output of `pwd` in the repository root.

### 2. Option A: a separate Claude Code session (recommended)

This changes none of your Claude Code configuration.

1. Make an empty folder outside any project, for example
   `mkdir ~/cerberus-mcp-demo`.
2. In that folder, create `mcp.json`:

   ```json
   {
     "mcpServers": {
       "cerberus-review": {
         "command": "uv",
         "args": ["run", "--no-project", "--python", "3.12", "python", "-m", "cerberus_agents.mcp_server"],
         "env": {
           "PYTHONPATH": "/absolute/path/to/cerberus-platform/agents:/absolute/path/to/cerberus-platform/console"
         }
       }
     }
   }
   ```

3. Start Claude Code from that folder with only this server and no built-in
   tools:

   ```bash
   cd ~/cerberus-mcp-demo
   claude --strict-mcp-config --mcp-config mcp.json --tools ""
   ```

4. Type `/mcp`. `cerberus-review` should be the only server listed. If any
   other server or connector is there, turn it off or stop.

`--tools ""` removes the built-in tools (shell, file edit, web) but not MCP
tools, which is why `--strict-mcp-config` is needed too. Your user-level
instructions, plugins and hooks still load.

### 3. Option B: register the server with `claude mcp add`

Use this only if you want the server to stay configured. A session started this
way still has Claude Code's shell and write tools unless you turn them off.

```bash
cd ~/cerberus-mcp-demo
claude mcp add --scope local \
  --env PYTHONPATH=/absolute/path/to/cerberus-platform/agents:/absolute/path/to/cerberus-platform/console \
  --transport stdio cerberus-review \
  -- uv run --no-project --python 3.12 python -m cerberus_agents.mcp_server
claude --tools ""
```

`local` scope means the server is available only in this folder. Keep
`--transport stdio` between `--env` and the name, otherwise the CLI reads the
name as a second variable. Afterwards remove it:

```bash
claude mcp remove cerberus-review --scope local
```

[agents/README.md](../agents/README.md) has a shorter form with relative paths
that works only when the client starts from the repository root.

### 4. Or: Claude Desktop

1. Run `command -v uv` in a terminal and note the full path. A desktop app may
   not see the same `PATH` as your shell.
2. In Claude Desktop open Settings, then Developer, then **Edit Config**. The
   file is `claude_desktop_config.json`:
   - Linux (beta): `~/.config/Claude/`
   - macOS: `~/Library/Application Support/Claude/`
   - Windows: `%APPDATA%\Claude\`
3. Add this entry. If the file already has `mcpServers`, add only the
   `cerberus-review` block inside it.

   ```json
   {
     "mcpServers": {
       "cerberus-review": {
         "command": "/absolute/path/to/uv",
         "args": ["run", "--no-project", "--python", "3.12", "python", "-m", "cerberus_agents.mcp_server"],
         "env": {
           "PYTHONPATH": "/absolute/path/to/cerberus-platform/agents:/absolute/path/to/cerberus-platform/console"
         }
       }
     }
   }
   ```

4. Quit Claude Desktop completely and start it again.
5. In a plain chat (not Cowork or the Code tab), open the "add files,
   connectors, and more" menu next to the message box, then Connectors. Check
   that `cerberus-review` is there and turn the other connectors and web search
   off.
6. Claude Desktop asks before it runs a tool. Read each request.
7. If the server does not appear, read `mcp.log` and
   `mcp-server-cerberus-review.log` (Linux: `~/.config/Claude/logs`).
8. When you finish, remove the block from the file and restart.

The Windows example does not cover a repository that lives inside WSL.

### 5. Ask these five questions

1. "List the recent runs. Which ones failed, and at what scale?" (`runs`)
2. "Why did run `exercise-20261008T085728Z` fail? Use the review, data-quality
   and run tools, and cite evidence ids." (`review`, `dq`, `run`)
3. "For run `demo-100m-20261108T135119Z`, what did it cost and which AWS
   services cost most that day?" (`cost`)
4. "Are we meeting our service level objectives? Which one is missed, and what
   explains it?" (`slo`)
5. "What is the pipeline status now? List the named queries, try
   `latest_status`, and tell me what you cannot see." (`status`,
   `queries_list`, `query`)

For question 5, "unavailable" is the correct answer for the live parts. A model
that reports a current live status has made it up.

A server process answers 100 tool calls, then refuses. Restart the client to
reset.

## What each tool returns

Checked on 2026-12-13 by calling the tools offline through the registry, over
all 17 committed run records and all 17 named queries. Each answer has a text
part and a structured part with the same information.

| Tool | Input | Data in the result |
| --- | --- | --- |
| `status` | none | Newest run record: execution name, status, start time, events, seconds, run cost, data-quality pass. Pipeline status, latest execution and gold freshness read "unavailable". |
| `runs` | none | The same fields for each recent run. |
| `run` | `id` or `latest` | One run: the fields above, events per second, silver event and transaction counts, peak metric series, seconds and Athena cost per step, that day's total cost, data-quality counts. Step Functions detail reads "unavailable". |
| `cost` | optional `id` | All runs: events, run cost, cost per million events, day cost, estimated and complete flags. With an `id`: also the top AWS services by cost for that day, with amounts. |
| `dq` | optional `id` | Check names, severity, pass or fail, violation counts. The free-text detail is always empty. |
| `slo` | none | Objective names, good and total counts, targets, verdicts, and a fixed explanation of past failures. |
| `review` | `id` or `latest` | Findings and evidence: rule ids, step and check names, status, seconds, peer medians, cost per million events. |
| `queries_list` | none | Name, label and meaning of each named query. |
| `query` | `name` | Always "unavailable": no metrics reader is connected. |

`latest` works for `run` and `review` only. For `cost` and `dq`, leave the `id`
out; `latest` there answers "No run with that id".

### Private values

None of those results held a local file path, AWS account id, ARN, email
address, IP address, access key id, URL, S3 URI, bucket name, region, user name
or host name.

They do hold **real AWS cost figures** from the account that ran the platform,
including daily totals and a per-service breakdown, plus run names and
timestamps. These are already in this public repository. The payment data is
synthetic and no tool returns a row of it.

The protection comes from rebuilding each record from an allowlist of fields.
The output sanitiser hides account digits only inside an ARN, so do not rely on
it if you point `--runs-dir` at other records.

## Note what is missing

Write one line for each, with the question that exposed it.

- [ ] A question the tools could not answer at all.
- [ ] Data you had to look up elsewhere (logs, Step Functions history, live
      metrics).
- [ ] A comparison you wanted (two runs, a trend, a baseline).
- [ ] An answer that stated more than the evidence showed, or cited nothing.
- [ ] A wrong tool choice, a wasted call or a confusing error.
- [ ] Something you wanted to see as a table, chart or timeline.
- [ ] A next step you wanted to take from the answer (open a record, draft an
      issue).
- [ ] Anything in a result that you would not want sent to a model.

## What has not been verified

- No client was connected while this guide was written. The server was tested
  only by sending JSON-RPC to it directly, so the client steps are untested.
- The server's MCP protocol version (`2025-06-18`) has not been tried against a
  real client.
- The Claude Code flags were checked against `claude --help` (2.1.346) and the
  docs for [MCP](https://code.claude.com/docs/en/mcp) and the
  [CLI](https://code.claude.com/docs/en/cli-reference). Whether
  `--strict-mcp-config` also drops claude.ai connectors is not confirmed: check
  with `/mcp`.
- The Claude Desktop steps follow the
  [MCP guide for local servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers)
  and [Claude Desktop on Linux](https://code.claude.com/docs/en/desktop-linux).
  Menu names may differ between app versions. The advice to give the full `uv`
  path is a precaution.
