# Upgrading to 0.123

`@nika-open/nika` 0.129.0 bundles engine 0.129.0
(`nika 0.129.0 (2dca9ccbe)`) and speaks its machine protocol, **2**, as
0.123 did. Engines and servers up to 0.122 speak protocol 1. Each package
version pairs with one protocol generation, so the move from 0.120.x is one
rule:

> **Upgrade the package and every `nika serve` it talks to together.**

| Your package | Your engine or server | Result |
|---|---|---|
| 0.129.x | 0.129.x | works: the pair this package is tested with |
| 0.123.x to 0.127.x, or 0.129.x | 0.123.x to 0.129.x | passes the identity probe (one protocol, 2); each call still checks the capability it needs (`artifacts` needs engine 0.123.2 or later) |
| 0.123.x to 0.127.x, or 0.129.x | 0.122 and older (protocol 1) | refused at the identity probe, before any job: `NikaCompatibilityError`, `capability: 'engineIdentity'`, naming the engine version |
| 0.120.3 | 0.120.x | works; that pair stays as it was |
| 0.120.3 | 0.123.x or later | refused at identity by the 0.120.3 package |

Engines 0.121 and 0.122 have no matching package: they already sent compile
questions of type `choice` while announcing protocol 1, which the 0.120.3
package refuses as a protocol error. Engine 0.128 had no package release:
the package goes from 0.127.0 to 0.129.0.

## From 0.127 to 0.129: the same protocol

0.129 keeps machine protocol 2, and its served document and health answer
are those of 0.127.0 apart from the version, the build and the embedded spec
commit: no route, schema or capability changes. The 0.129.0 package is the
API of 0.127.0 on the new engine. This section covers engine 0.128 too. What
changes is what the engine accepts, where a local trace is written and what a
run returns:

- **A local trace follows the workflow's project.** A workflow you name by an
  absolute path keeps its trace in the folder of the nearest `nika.yaml`
  above it, else in the workflow's own folder when that is outside the folder
  the engine was started from. It used to be written under the working
  directory of your app. `receipt.trace_path` is then an absolute path, and
  `traceVerify(receipt)` reads it as before. If your code joins that value to
  its own working directory, or cleans up `.nika/traces/` there, change it.
  Trace retention now keeps the ten newest failed runs of a workflow and its
  ten newest other ones.
- **A failure says why.** `result.error` of a local run carries the failed
  task's `details` when it has some: a failed `nika:fetch` names its class in
  `details.failure` (`status`, `timeout`, `dns`, `connect`, `tls`,
  `challenge` and others). They come with the secrets of the run masked, and
  at most 64 KiB of them.
- **A bot challenge is a failure.** A `nika:fetch` with no `response:` used to
  return an empty page as a success when a bot wall answered `202`; it now
  fails with `details.failure: 'challenge'`. A workflow that reads such an
  answer itself declares `response:`.
- **Folders a workflow may write.** Before an `exec:` command starts, the
  engine makes the folders the workflow's write grants name (`out/**` or
  `out/`). A plain `mkdir out` under such a grant now fails with
  `File exists`: drop it or write `mkdir -p`. On macOS a granted folder can be
  emptied by a command, not removed or renamed, so `rm -rf out && mkdir out`
  fails too.
- **More files are refused before they run.** A task that binds a task's
  output beside its error, when no state admits both, is `NIKA-DAG-006`. A
  child workflow that cannot start stops the parent before its first task,
  with the child's own access code (`NIKA-1800`, `NIKA-1803`). Run
  `./node_modules/.bin/nika check` on your workflows before you switch.
- **An agent seat no longer pauses for a shell command.** A command a seat
  asks to run in its own shell is refused, whatever `permits.exec` grants,
  and the agent goes on: give the workflow an `exec:` task instead. Its web
  fetches are settled by `permits.net.http`. Only an approval of one of the
  seat's own MCP tool calls still pauses the run. The Codex seat now runs
  codex-acp 2.x and the Claude Code seat claude-agent-acp 0.118.1;
  `nika doctor` names an older adapter with the command that updates it.
- **Answer paused runs before you upgrade.** An answer to an approval gate is
  bound to the tasks behind it as they were when the question was asked. A
  run paused by an earlier engine carries no such record, so its answer is
  refused with `approval.content_mismatch` (`NIKA-SEC-010`); resuming it
  without an answer asks again.
- **Prices.** Two OpenRouter models are admitted at the prices listed on
  2026-12-19: under a `maxCostUsd` below about $0.21 for GLM 5.3 Flash or
  $0.35 for MiMo V2.6 Flash, a call is refused before it starts.
- **New in the engine, through your files.** An `infer:` or `agent:` task may
  choose its own access path and name the routes that take its place
  (`fallback:`), `infer:` has a bounded `classify:`, `nika:fetch` returns
  response headers and links, and a `nika:write` marked `keep_on_failure:
  true` stays when the run fails.

## From 0.126 to 0.127: the same protocol

0.127 keeps machine protocol 2, and its served document and health answer
are those of 0.126.1 apart from the version: no route, schema or capability
changes. The 0.127.0 package is the API of 0.126.1 on the new engine, with
one fix of its own to `traceVerify()` over HTTP. What changes is what a
project records before a run calls an MCP server, what the engine accepts
and what a run returns:

- **`traceVerify()` over HTTP reads `exit`.** The server keeps the tier the
  journal attained in `verdict` and carries a failed verification in its
  `exit` and `reason`, as the engine's served document says to read them:
  a seal whose signature does not verify keeps `verdict: 'ok'` beside
  `exit: 2`. `verified` now also requires `exit` to be 0; from a server that
  sends no `exit`, the `reason` decides. The result types `exit`.
- **Approve each MCP server once more.** A run reaches an MCP server only
  while its approval is on record for the project: `nika mcp approve
  <server>` now records it under `~/.nika/guard/`, so approve under the home
  your engine or `nika serve` runs with. Until a server approved before 0.127
  is approved again, a call to its tools is refused with `NIKA-MCP-006`
  before any process starts or any request leaves, and `nika check` reports
  an `mcp-pins` hint. A server whose tool list holds a name the engine's
  Unicode 16.0 rule refuses (an empty name, one past 128 code points, or one
  with a control, format, white-space or default-ignorable code point) is
  refused at `nika mcp approve` and, once approved, fails to connect with
  `NIKA-MCP-002` until the server renames that tool. A run whose `nika.yaml`
  or MCP state files (`.nika/mcp_servers.json`, `.nika/mcp_pins.json`)
  change while it runs
  fails `NIKA-1713` with the cause `refused`, and does not resume; while a
  project file such a run changed keeps that content, every run that guards
  it is refused with `NIKA-1713` before any event.
- **Review the globs in `permits.tools`.** A `*` now matches inside one
  segment: it stops at `/` and at the namespace colon, and `**` matches any
  characters. `mcp:*` admits no MCP tool: write `mcp:<server>/*` or
  `mcp:**`. `nika:*` admits the single-segment builtins; a grouped tool needs
  `nika:connectome/*` or `**`. An agent's `tools:` entry fits
  `permits.tools` only when one grant admits every tool it may admit.
- **More files are refused before they run.** An `mcp:` reference whose
  tool name holds a character outside `[A-Za-z0-9_.-]` is refused at parse.
  `nika check` judges `agent:` tasks and child workflow calls under the
  order law (`NIKA-SEC-015`), such as an `exec:` downstream of an agent whose
  `tools:` admit `nika:fetch`, `nika:notify` or an `mcp:` server, and
  refuses an agent whose own `tools:` hold the three trifecta legs
  (`NIKA-SEC-009`). A `permits.fs.write` grant over `~/.nika` is refused
  (`NIKA-AUTH-012`), and so is a call graph past 64 files (`NIKA-COMP-001`).
  A composed child now runs inside the boundary of every workflow above it.
  Run `./node_modules/.bin/nika check` on your workflows before you switch.
- **A run can return other data.** A fifth image delivered to an `agent:`
  task's `images.save` fails `NIKA-AGENT-007` on every seat, where Codex
  failed `NIKA-INFER-001`, and a save whose extension names another type
  than the bytes fails `NIKA-INFER-006` before any write; an image's
  `mime_type` is read from its bytes. `nika:write` and `nika:edit` refuse a
  project file or an MCP state file, under any letter case, before the
  write (`NIKA-AUTH-012`). A `cost_usd` in a tool's own output is spend only
  for `nika:image_generate` and `nika:tts_generate`: an MCP tool's figure
  stays in its output and no longer counts toward the total or `maxCostUsd`.
  A refused read of `nika:chart`'s `data.path`, `nika:image_fx`'s input or
  `nika:image_generate`'s edit inputs keeps its code (`NIKA-SEC-004`,
  `NIKA-AUTH-012`) instead of reading as the tool's own read failure. Where
  a default reads the seat order, as `access: 'harness'` does, a gemini-cli
  seat now ranks after every other ready seat (alone, it is still picked),
  and an OpenCode seat runs only when named.
  The engine ships no MCP price yet: under a cost cap an MCP call runs and
  counts as unpriced, a total beside it reads as a floor, and what the
  service bills comes on top. A run whose every model rides a seat is no
  longer refused at launch by its model's API price (`NIKA-1709`). Prices
  come from the table of 2026-12-07 (GPT-5.6 Sol at $5 input and $30 output
  per million tokens, for one), and a trace that pinned the table of
  2026-11-24 refuses its cost replay. At a stop, an unwind task that already
  ran is no longer reported `cancelled`.
- **A gate can pass on a kept yes.** `nika consent grant`, typed at a
  terminal after a yes the person typed there, keeps that yes. A fresh
  `nika run` of the unchanged workflow, or an armed beat, then passes that
  confirm gate on the record instead of pausing, journaled with the source
  `standing` and a `consent_reused` frame. A gate with a `default:`, a
  resumed run and a run where an agent host is detected never use a record.
  If a file the record holds changes after the gate, the run stops: a
  started task it refuses fails `NIKA-SEC-010`, the tasks that had not
  started settle `cancelled` with the cause `world_changed`, and the run
  settles `failed`.
- **New frame kinds read as engine events.** The engine journals new
  frames, among them `agent_session_opened`, `agent_vision_sent` and
  `consent_reused`. A frame kind this package does not name reaches
  `run.events()` as `engine.event`, with the frame on `raw`.
- **New in the engine, through your files.** A workflow can call a remote
  MCP server by `url`, a project's `connections:` keep an API credential in
  the transport, never as a workflow value, and an `agent:` task can run on
  Google Antigravity (`access: 'antigravity'` reaches the engine as any pin
  does), send reference images with `vision:` or, on `claude-code`, draw
  with `images.draw`. These are workflow and engine features: no call of
  this package changes for them.

## From 0.125 to 0.126: the same protocol

0.126 keeps machine protocol 2, and its served document and health answer
are those of 0.125.2 apart from the version: no route, schema or capability
changes. The 0.126.1 package is the API of 0.125.2 on the new engine.
Engine 0.126.0 is a corrective release, most of it on agent seats over ACP,
and 0.126.1 a security release. What changes is what the engine accepts and
what a run returns:

- **More files are refused before they run.** A secret that reaches a
  builtin's path argument (`nika:read` and `nika:write` `path`, a media
  generator's `output_dir` or `filename_prefix`, a `nika:image_compose`
  input) meets `NIKA-SEC-006` at check, whatever its `egress:`: name the
  path in the file, or pass it through `inputs:` or `const:`. On an
  `agent:` task, `temperature` on any seat and `max_turns` on any seat but
  `claude-code`, which 0.125.2 dropped in silence, are a check blocker and
  refused at run before the seat is asked for a session (`NIKA-465`). A jq
  program longer than 64 KiB or nested deeper than 256 estimated levels is
  refused (`NIKA-VAR-005` at check), and a file command's path operand in
  an `exec:` task is judged with its `..` segments resolved. Run
  `./node_modules/.bin/nika check` on your workflows before you switch.
- **A run can return other data.** An `agent:` task on an ACP seat without
  `schema:` outputs its turn's last message, where 0.125.2 ran every
  message of the turn together. On `claude-code`, `max_turns` is now sent
  to the session, which stops there, and the task fails `NIKA-INFER-001`.
  A task whose seat fails under a declared `run.access` fails
  `NIKA-INFER-001`, where it carried `NIKA-1803`, `NIKA-1804` or
  `NIKA-1805`: that number moves to the task's
  `error.details.access.diagnostic`. A `fromjson` text or a jq value nested
  deeper than 127 levels, which 0.125.2 read, is refused with a typed error
  (`NIKA-VAR-004` in a binding, `NIKA-BUILTIN-JQ-001` in `nika:jq`).
- **A seat loads less of your setup.** The `claude-code` seat no longer
  loads your Claude settings files, MCP servers, `CLAUDE.md`, hooks or
  skills, and a `codex` session that would see a project's `.codex` entry
  is refused before it opens.
- **A redirect keeps the run's secrets (0.126.1).** On a redirect to
  another origin, `nika:fetch` and `nika:notify` drop every header that
  carries a secret of the run, and refuse with `NIKA-SEC-004` a redirect
  that would resend one in its body or carry one in its URL. A redirect on
  the same origin is unchanged.
- **A resume from the shell needs its inputs again.** `nika run --resume`
  that leaves out a `--var` the paused run was given exits 3 and names it.
  This package starts no resumed run, so its own calls are unchanged.

## From 0.124 to 0.125: the same protocol

0.125 keeps machine protocol 2 and changes no `nika serve` object this
package reads closed. What its served document adds is new routes and new
members of request bodies: `owner`, `labels` and `retry` on the by-name form
of `POST /v1/jobs`, `owner` and `labels` on a schedule. The 0.125.0, 0.125.1
and 0.125.2 packages are the API of 0.124.5 on the new engine: they send none of
these members and have no method for these routes yet, which a later package
version adds:

- `GET /v1/jobs`, the filtered and paged job list (capability `jobList`);
- `GET /v1/occupancy`, what the server holds against its limits
  (`occupancy`);
- `POST /v1/jobs/{id}/retry` and `GET /v1/jobs/{id}/attempts`, a new attempt
  of a settled job and the attempts of a job (`jobRetry`);
- `GET /v1/schedules`, `DELETE /v1/schedules/{id}` and
  `POST /v1/schedules/{id}/trigger` (`scheduleManage`).

They are in the pinned `openapi.json` and the types generated from it
([http-api.md](http-api.md)). On the server side:

- **The job store moves to format 4.** A 0.125 server rewrites a 0.124 job
  store when it takes the state root, and an older engine refuses a store
  0.125 wrote: keep a copy of the state root while a downgrade must stay
  possible. `/health` reports `storeFormatVersion.jobs: 4`, a field this
  package does not read.
- **An owner can be held to a bound.** A server started with
  `--max-queued-per-owner` answers an admission past it with
  `429 owner_queue_full`, and the jobs this package admits state no owner,
  so they share one lane. `run()` then rejects with `NikaOperationError`
  (`status` 429, `code` `owner_queue_full`); nothing was admitted, and the
  same call with the same idempotency key is admitted once the lane has room.
- **A job can be started again.** A server started with
  `--retry-interrupted restart` or `resume` (the default is `off`) runs a job
  whose run lost its resident again, and `POST /v1/jobs/{id}/retry` does it
  on request: same job id, a new execution and trace identity. This package
  reads one attempt per job. An observer that already read one attempt's
  identity refuses a durable job that names another (`NikaProtocolError`),
  so leave the default while this package observes those jobs.
- **A settled job can be forgotten.** `--job-retention` forgets a settled
  job and its idempotency key after the window: keep the window longer than
  your callers retry and reattach.

0.125.1 is a corrective release on the same protocol and served document,
and its exec floor refuses some workflows 0.125.0 ran. A `command:` argv
that deletes recursively (`rm -r`, `rm -rf`, `find … -delete`) an absolute
path, or one that climbs above the working directory with `..`, meets
`NIKA-SEC-001` at check, and the run refuses it before spawn; on a `shell:`
line, the run refuses the same delete before spawn. A delete inside the
working directory stays admitted: name the path relative to it (`cwd:` sets
it), or use `nika:remove_file` under a `permits.fs.write` bound. Run
`./node_modules/.bin/nika check` on your workflows before you switch.

0.125.2 is a corrective release on the same protocol and served document,
and `nika check` refuses some files 0.125.1 accepted. A secret that reaches
an `exec:` task's `cwd:`, a task's `model:`, an agent's `images.save:` path
or the `args.model` of `nika:tts_generate` or `nika:image_generate` meets
`NIKA-SEC-006` at check, whatever its `egress:`, and a run holding an older
report refuses the task before it starts. Pass such a value through
`inputs:` or `const:` instead. The check also follows a secret through a
group fold, a recovered value and a `for_each:` item. In the kit, the run
guard hook answers a deny with exit 2 and the verdict on stderr, the
Cursor hooks files declare `version: 1` (a project an earlier `nika init`
set up keeps its own `.cursor/hooks.json`: add the key by hand, or remove
the file and run `nika init` again), and `nika init` and `nika compile`
refuse with exit 3 to write through a link. Run
`./node_modules/.bin/nika check` on your workflows before you switch.

## From 0.123 to 0.124: the same protocol

0.124 keeps machine protocol 2 and changes no `nika serve` route, schema or
field this package reads closed, so moving from 0.123.x needs no new rule:
upgrade the package and every `nika serve` together, with the steps below.
The package itself changes one word a local `run.events()` consumer may
match: a skipped or cancelled task now arrives as `task.skipped` or
`task.cancelled`, no longer as an `engine.event` (see
[runs.md](runs.md#watch-a-run-runevents)). The rest is in the data your app
reads (the
[changelog](https://github.com/nika-open/nika-client/blob/main/CHANGELOG.md)
lists it):

- **More workflows are refused before they run.** A child workflow is judged
  through the task that calls it, and untrusted content is followed through
  a file a builtin reads (`NIKA-SEC-009`, `NIKA-SEC-014`). A gate inside the
  child does not clear its caller: give the parent a blocking `nika:prompt`
  of its own before the call, and bind a confirm gate's answer on a call
  whose child acts (`with: { go: "${{ tasks.ask.output }}" }` and
  `when: ${{ with.go == true }}`). On an `infer:` seated over ACP
  (`run.access.protocol: acp`), `temperature`, `max_tokens`, an enabled
  `thinking` budget or a `vision:` URL blocks `run_ready`. A seat route
  without ACP does not send `temperature`, `max_tokens` or `thinking`, and
  check does not flag them; from 0.124.1 the run refuses any `vision:`
  there (`NIKA-432`) and check blocks `run_ready` on it, since that command
  never carried an image.
  `temperature` on `openai/gpt-5`, `gpt-5-mini`, `gpt-5-nano` and the
  o-series is refused. Run `./node_modules/.bin/nika check` on your
  workflows before you switch.
- **A local check names what a rehearsal still reaches** (0.124.1):
  `verdicts.network_tasks` lists the tasks whose own fetch, MCP tool or paid
  media call can reach the network, which `mock/echo` does not stub, and a
  finding's `span` in a file saved with a byte-order mark counts the mark.
- **A file can ask its route for a service tier** (0.124.2):
  `run.access.service_tier` takes `standard` or `fast` on the codex seat over
  ACP. A local run's terminal frame carries the selection receipt, which
  `readNikaAccessSelection(event)` reads: what the file asked, what was sent
  and what the session read back. An engine that reads the key lists
  `accessServiceTier` in `supportedCapabilities`; an older engine refuses
  the file when it parses it
  ([the file's own access contract](runs.md#the-files-own-access-contract-runaccess)).
- **A server can be asked what a file's route offers** (0.124.3):
  `accessOffer(workflow)` reads, without a prompt, the models, the exact
  reasoning efforts and the service tiers that the sessions of the file's
  own `run.access` route list now, each row with the time it was read. It
  needs a server that lists `accessSessionOffer` in `supportedCapabilities`;
  on another server, and on the local engine, it rejects with
  `NikaCompatibilityError` before any request
  ([ask what a route offers](server.md#ask-what-a-route-offers)).
- **A server can run an unpriced route under its operator's standing rule**
  (0.124.4): `nika serve --cost-policy` names an API route the engine's
  catalog does not price and bounds the runs on it, and a job inside the
  rule then needs no per-run cost review. The engine records that admission
  in the job's settlement, as `cost_admission` (`nika/cost-admission@1`):
  the rule, its bounds, and whether the price is `unknown` or
  `host_declared`. This package does not type it: it rides
  `result.settlement` untyped, as every settlement field the package does
  not know does. A server started with the flag lists
  `costStandingPolicyV1` in `supportedCapabilities` and describes the field
  in the document it serves; without the flag, a 0.124.4 server lists the
  capabilities and serves the document 0.124.3 did, its version aside
  ([settlement](http-api.md#settlement)).
- **A failed harness turn fails its task** (`NIKA-1804`, `NIKA-1805`) where
  0.123 settled it `succeeded` with the error text as its output.
- **A refused `vars` pair names its code** (`unknown_input`,
  `input_type_mismatch`) instead of the package's `run_refused`.
- **The artifact manifest lists more files**: the sheet `nika:image_compose`
  saves, an agent's image saved with `images: { save: }` beside the image
  itself, and from 0.124.1 each file a `for_each` fan-out saved.
- **The keyless system voice is unpriced local work**: a run whose only spend
  it is settles `unpriced`.
- **Under a cost cap, paid media is priced or refused.** The engine bills
  image and speech calls from a dated price table against `maxCostUsd`, a
  project `ceiling:`, a server's `--run-cost-ceiling` or a schedule's
  `maxCostUsd`, as it already did xAI images: OpenAI `gpt-image-2`,
  `gpt-image-2.5-sunburst` and `gpt-image-2.5-flare` (these two from the
  usage they report), five Gemini image models, OpenAI `tts-1` and
  `tts-1-hd`, and nine ElevenLabs models. Any other paid media call is
  refused before any request (`NIKA-1709`, or `NIKA-1704` when only the run
  decides it), OpenAI's default voice `gpt-4o-mini-tts`, `gpt-image-1.5` and
  `gpt-image-1-mini` included, so a beat on one of them reads `UNREADY` at
  `nika arm`. Move speech to `tts-1`, `tts-1-hd`, a priced ElevenLabs model
  or the keyless `provider: system` voice, and images to `gpt-image-2` or a
  2.5 model.
- **A `vision:` file is a read.** Grant each file in `permits.fs.read`: with
  no `permits:` block it is refused (`NIKA-AUTH-006`); outside the grant, or
  under a block that grants no read at all, a computed path included, it is
  refused too (`NIKA-SEC-004`). `./node_modules/.bin/nika check
  --infer-permits <file>` prints the block for a literal path. A secret in a
  vision entry now needs `egress: [{ to: "infer" }]`.

## Steps

1. **Update the package.** `npm install @nika-open/nika@0.129.0`, then
   check what you installed:

   ```sh
   node -p "require('@nika-open/nika/package.json').version"       # 0.129.0
   ./node_modules/.bin/nika --version                              # nika 0.129.0 (2dca9ccbe)
   ```

2. **Point `NIKA_BIN` at a 0.123 or later engine, or unset it.** An explicit `bin` or
   `NIKA_BIN` wins over the bundled engine, and the package's own `nika`
   command refuses a protocol-1 engine there too
   (`NIKA_BIN=<a 0.122 binary> npx nika --version` exits 1).

3. **Upgrade each server.** Install engine 0.129.0 where your `nika serve`
   runs (`brew install nika-open/tap/nika`,
   `curl -LsSf https://nika.sh/install.sh | sh`, or the container image
   `ghcr.io/nika-open/nika:0.129.0`). Keep a copy of its state root first if
   you may need to go back to 0.124: the new server moves its job store to
   format 4, which older engines refuse. Stop the old server as usual
   (Ctrl-C drains running and queued jobs for up to 30 seconds), and start
   the new one with the same flags: from 0.127 the engine evaluates jq in
   helper processes of its own binary, and on macOS a server left running
   on a binary replaced in place fails those evaluations until it restarts.
   Then check its identity:

   ```sh
   curl -s http://127.0.0.1:8787/health   # "engineVersion":"0.129.0", "machineProtocolVersion":2
   ```

4. **Run your tests against the new pair.** Nothing in `check`, `run`,
   `events`, `result`, `cancel`, `attachRun`, `schedule` or `traceVerify`
   changed its signature: 0.123.0, 0.124.0 and 0.124.2 only add exports,
   0.124.1 one optional field, `verdicts.network_tasks`, 0.124.3 one
   method, `accessOffer`, with its types, and 0.124.4, 0.124.5, 0.125.0,
   0.125.1, 0.125.2 and 0.126.1 nothing, 0.127.0 one optional field on
   the `traceVerify()` result, `exit`, and 0.129.0 nothing. The changes are in the data those
   methods return: from 0.123, in the sections above; from 0.120.x, below.

## What changed in the data from 0.120

- **Compile questions.** A question may now be `type: 'choice'` with
  `options[]` (at least one); answer it with one option's `key`. A `text` or
  `literal` question carries no options. An outcome may carry
  `requested_trigger`: the schedule the intent asks for, to bind through
  `schedule()`, never a grant. See [compile.md](compile.md).
- **Provider-backed compile.** Over HTTP, `cognition: 'explicitProvider'`
  asks a server seated with `nika serve --authoring-model` for one authoring
  round (`compileNativeV2`), its `replay_token` answers the kept round, and
  the judged answer round (`compileJudgedAnswerRound`) replays the kept plan
  with your answers and only judges it. `nextCompileRequest()` builds the next
  round and `isNikaCompileHeld()` reads the held marker. Generation-2
  requests also carry what your local engine observes of the files the
  intent names (`observed_world`; `observe: false` turns it off). Locally,
  `authoringModel`, `decisionModel`, `limits`, `fresh` and `output` map to the
  CLI's flags.
- **Scheduled receipts.** A `catch-up-once` firing's `receipt.origin` may
  carry `missed_first` and `missed_count`: the silence it answers for. If you
  validate receipt fields yourself, allow them.
- **Server frames.** `JobEvent.at` (when the server admitted the event) and
  `evidence` (a reported journal loss, copied to `result.evidence`) are now
  part of the pinned contract the package checks.
- **A long provider round no longer fails at 300 seconds.** The package
  posts a provider round without a deadline through `node:http`, so Node's
  built-in `fetch` header timeout no longer cuts it short.

The full list is in the [changelog](https://github.com/nika-open/nika-client/blob/main/CHANGELOG.md). The engine's own
changes are in its release notes
([0.123.0](https://github.com/nika-open/nika/releases/tag/v0.123.0),
[0.124.0](https://github.com/nika-open/nika/releases/tag/v0.124.0),
[0.124.1](https://github.com/nika-open/nika/releases/tag/v0.124.1),
[0.124.2](https://github.com/nika-open/nika/releases/tag/v0.124.2),
[0.124.3](https://github.com/nika-open/nika/releases/tag/v0.124.3),
[0.124.4](https://github.com/nika-open/nika/releases/tag/v0.124.4),
[0.124.5](https://github.com/nika-open/nika/releases/tag/v0.124.5),
[0.125.0](https://github.com/nika-open/nika/releases/tag/v0.125.0),
[0.125.1](https://github.com/nika-open/nika/releases/tag/v0.125.1),
[0.125.2](https://github.com/nika-open/nika/releases/tag/v0.125.2),
[0.126.0](https://github.com/nika-open/nika/releases/tag/v0.126.0),
[0.126.1](https://github.com/nika-open/nika/releases/tag/v0.126.1),
[0.127.0](https://github.com/nika-open/nika/releases/tag/v0.127.0),
[0.128.0](https://github.com/nika-open/nika/releases/tag/v0.128.0),
[0.128.1](https://github.com/nika-open/nika/releases/tag/v0.128.1),
[0.129.0](https://github.com/nika-open/nika/releases/tag/v0.129.0)),
and what 0.129 does not do yet is on the
[known limits](https://docs.nika.sh/changelog/known-limits) page.

## Coming from 0.115 or 0.116

Read [migrating-to-0.116.md](migrating-to-0.116.md) first: it maps the
retired 0.115 clients (`@supernovae-st/nika-client`, `LocalNika`) onto the
one `Nika` class, then come back here.
