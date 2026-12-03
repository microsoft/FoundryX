# FoundryX Builder

A separate legacy Copilot plugin: `foundryx-builder`, skill `foundryx-builder`,
Canvas `foundryx-mcp-canvas`. Requires no FoundryX CLI or Portal.

## Build and export

Use Node 22.13+ (or Node 24).

```sh
npm ci
npm test
npm run build
npm run pack -- --out ../foundryx-mcp-export
```

The output destination must be explicit, new and outside the source tree.
Export includes built assets, runtime modules, skill, MIT license and bundled
React dependency notices; it excludes development dependencies, source maps,
environment profiles and private maintainer material. Install the exported
directory using the target Copilot host's legacy plugin installation UI.

## Pilot workflow

Enable the plugin's single `foundryx-builder` MCP entry and sign in **in
Copilot** or click **Sign in** on the disconnected **FoundryX Builder** Canvas
gate. Clicking **Sign in** delegates OAuth to Copilot's
`session.rpc.mcp.oauth.login` RPC, validates the returned
`https://login.microsoftonline.com` URL, and opens your system browser so
Copilot stores the token in its native MCP OAuth store and reconnects the
shared server for both Canvas and Chat. It uses the staging public CLI
application registration's client ID,
not the CLI executable or credential cache. No tokens enter the plugin or
renderer.
Staging must separately enable `/mcp` and approve the target host's OAuth
callback on that public registration. Sign in as a home-tenant member through
the advertised Entra v2 `/organizations` authority. The staging home tenant and
all already-active onboarded customer tenants use the same HTTPS endpoint and
connection under existing FoundryX admission and project permissions, not an
MCP tenant allowlist. Stage one does not support or verify B2B guest sign-in,
directory picking/switching, tenant-specific profiles, or an OAuth broker.
That scope is not a guest-claim rejection policy. Native fresh home-tenant
sign-in for both the provider and a second onboarded tenant remains an acceptance
gate. This package does not configure consent, callbacks, credentials or deployments.

Open **FoundryX Builder**. Choose an active project with Project User or
higher access. The header selector lists **+ New agent** alongside owned agent
versions and statuses. Selecting an owned agent inspects its safe definition
through `get_my_agent` (including Managed Copilot Harness and Copilot toolset
status) and lets you **Duplicate to new draft** without modifying the deployed
version (agents with custom per-capability Copilot toolset overrides remain
runnable and inspectable, with duplication disabled). Select **+ New agent**
(creates a **Managed Copilot harness** draft), choose a ready allowed model,
configure the Copilot built-in toolset toggle, write instructions, and
optionally attach one supported read-only connection. Click
**Create & deploy** deliberately. The new version is selected only after an
owned-list readback matches. Select a ready Prompt Agent (Managed Copilot
Harness or plain), enter exact test input and click **Run agent**. The final
answer, citations, warnings, safe tool evidence and response/conversation IDs
are from FoundryX, never a Copilot-generated substitute. Unsupported kinds
cannot run.

Chat actions can edit or prepare but cannot execute creation or invocation.
**Improve instructions with Copilot** queues only requested draft context in
the owning session. Returned suggestions require a separate **Apply** click,
expire after five minutes, and are single-use. The session, panel, caller,
project and exact draft revision must still match at acceptance and Apply.
No composer prefill or automatic deployment follows Apply.

Context switches, edits, reloads and closing the panel invalidate suggestions
and pending results. Caller continuity is refreshed through the same MCP entry
before pending data is shown or applied, including periodic displayed-state
refresh. A discarded result does **not** cancel an already submitted operation.
Duplicate in-flight create/run clicks are blocked. No mutation is retried.
Create captures the rendered project and draft ID/revision; Run captures the
rendered project, agent ID/version and exact input at click time. Queued clicks
are rejected, never updated to newer Chat or Canvas state.

Each Canvas data or mutation request carries an optional
`expected_caller_binding`. The backend compares it with the identity validated
on that same request before business work, and binds successful data and tool
errors to that caller. Canvas verifies the returned binding as well as refreshing
identity before showing results. Direct MCP callers can omit the expectation;
all existing authentication and authorization checks still apply. The binding is
continuity evidence, not an approval receipt or authorization credential.

For **outcome unknown**, refresh My agents and reconcile ID/version/name.
Inspect owned Prompt Agent definitions through `get_my_agent` or an existing
authorized client; this pilot has no conversation-read MCP tool, so use an
existing authorized client as the same caller to read stored
conversation/response details. Correlation IDs are shown when available.
If readback is inconclusive, retain the unknown outcome; do not infer failure.
An oversize or elapsed result keeps available safe request, conversation,
response and creation identifiers. A create submitted to the service that
cannot be read back is unknown, even when the readback reports denied/not found.
A rejection before submission remains distinct.

### Timeout boundaries

The extension allows at most 20 seconds of host preparation before dispatch,
120 seconds for read calls, and 270 seconds for mutation calls
(`create_prompt_agent` and `invoke_agent`). MCP waits at most the lesser of
90 seconds (reads) or 240 seconds (mutations, aligned with
`HOSTED_RESPONSE_TIMEOUT_SECONDS`) and the service operation budget, including
authentication, body receipt and preflight. It rejects expired preflight before
entering create/invoke service work. This leaves 30 seconds of headroom inside
the extension's total wait.
The backend's timed-out worker keeps its existing work-pool slot until it
finishes; timeout/disconnect is not native cancellation. Once service work was
dispatched, retain unknown/no retry. IDs not yet available at timeout cannot be
invented; late work may require reconciliation through owned listings.

Shared REST behavior is unchanged: native response HTTP calls still allow
240 seconds per HTTPX timeout phase, ordinary HTTP calls use the configured
timeout (60 seconds in staging), and the shared operation setting is 600 seconds
in staging. None of those is an end-to-end native cancellation guarantee.
The API container launches Uvicorn without a configured whole-request deadline;
Node's loopback request/header timeouts bound incoming bytes, not tool execution.

The host-provided SDK is not bundled or pinned here, and its tool-RPC/remote-MCP
timeouts cannot be established from this package. Deployment ingress likewise
does not declare an MCP-specific request timeout. Before native acceptance,
confirm each host build and effective ingress/proxy limit permits the 240-second
backend mutation response plus transport headroom (and the 270-second extension
wait).
If a host terminates earlier, keep the operation unknown and block distribution
pending a supported host/ingress decision; do not silently retry or raise shared
REST limits to hide it.

## Host contract and trust boundaries

The host provides `@github/copilot-sdk/extension` (not bundled). The runtime
uses session-owned `createCanvas` / `joinSession`, callback `sessionId`,
`extensionId`, `canvasId`, `instanceId`, `session.send({mode:"enqueue"})`,
`session.rpc.mcp.listConfigured`, `mcp.list`, `mcp.oauth.login`,
`tools.getCurrentMetadata` and `tools.execute({name, arguments})`.
Only enabled `source:"plugin"`, `sourcePlugin:"foundryx-builder"` server
`foundryx-builder` at the pinned staging HTTPS URL qualifies. Tool names come
from actual offered metadata's `mcpServerName`/`mcpToolName`, never guessed
prefixes. Missing/ambiguous ownership or tool metadata fails closed.

The host must preserve `structuredContent`, either on its canonical result or
inside a JSON MCP envelope in `textResultForLlm`; free-form tool prose is not
parsed as success. Domain errors preserve safe codes and correlation IDs.
Public staging IDs and URL were read from deployment configuration/inventory.
Versions are strings or null for unknown/saving creations. Null versions remain
visible but cannot be run, even if a stale status says `ready`. Runnable agents
must have a known string version and `ready` status.
New names use 1–80 native characters (`[A-Za-z0-9][A-Za-z0-9_-]*`).
Model and connection IDs and expected versions are limited to 100 characters;
instructions and invocation input are limited to 32,768 characters.

### Offline host/browser harness API

Import `startHost` from `extensions/foundryx-mcp-canvas/host.mjs` and call
`await startHost({joinSession, createCanvas, assetRoot})`.
`createCanvas(spec)` captures and returns the declaration; `joinSession`
returns the session stub. `assetRoot` is the absolute built `dist/public`
directory. The returned runtime has async `close()` for cleanup.

Open via `await spec.open({sessionId, extensionId, canvasId:
"foundryx-mcp-canvas", instanceId})`. The session's `sessionId` must match.
Navigate the returned `url` **including its fragment**. Invoke Chat actions
through `spec.actions.find(a => a.name === name).handler({...context,
actionName:name, input})`; close via `spec.onClose(context)`.
Use a unique instance ID for each panel. Reopening rotates its listener and
capability. Browser attachment invalidates previous renderer context.

The session stub must implement:

- `rpc.mcp.listConfigured()` → `{servers:[{name:"foundryx-builder",
  enabled:true, source:"plugin", sourcePlugin:"foundryx-builder",
  sourcePluginVersion:"0.1.0"}]}`
- `rpc.mcp.list()` → `{servers:[{name:"foundryx-builder",
  source:"plugin", sourcePlugin:"foundryx-builder", status:"connected",
  url:<the declaration's staging URL>, owned:{installationId:"fixture"}}]}`
- `rpc.mcp.oauth.login({serverName,clientName,callbackSuccessMessage})` → `{}`
  when already authenticated via host cache or `{authorizationUrl}` on
  `https://login.microsoftonline.com` when interactive browser sign-in is needed.
- `rpc.tools.getCurrentMetadata()` → `{tools:[{name:<actual offered name>,
  mcpServerName:"foundryx-builder",mcpToolName:<raw backend tool name>}]}`
- `rpc.tools.execute({name,arguments})` → canonical
  `{resultType:"success",textResultForLlm:"",structuredContent:<backend data>}`;
  preserve domain errors as `isError:true` with the backend structured error.
- `send({prompt,mode:"enqueue"})` captures only user-clicked handoff messages.

Renderer requests are same-origin `GET /api/state` or JSON `POST` to the
following routes, with `x-foundryx-canvas` set to the URL fragment:

| Route | JSON body |
|---|---|
| `/api/attach`, `/api/liveness`, `/api/login`, `/api/refresh`, `/api/new` | `{}` |
| `/api/project` | `{project_id}` |
| `/api/draft` | `{draft_id,revision,changes:{name?,model_deployment?,instructions?,connection_id?}}` |
| `/api/select` | `{agent_id,version}` |
| `/api/input` | `{input}` |
| `/api/create` | `{project_id,draft_id,revision}` |
| `/api/run` | `{project_id,agent_id,expected_version,input}` |
| `/api/improve` | `{draft_id,revision,change}` |
| `/api/apply`, `/api/discard` | `{request_id}` |

Responses are current snapshots (or `{request,state}` for improve).
Snapshots include `connected`, `login`, `projects`, `project_id`, `mode`, `agents`, `models`,
`connections`, `draft:{id,revision,name,model_deployment,instructions,connection_id}`,
`selected`, `selected_detail`, `detail_loading`, `test_input`, `result`, `suggestion`, `preparation`, `error`, `busy`,
`submitted_draft` (the consumed create revision, to disable replay).
`suggestion_request` contains only the outstanding request ID and expiry,
or null; it disables duplicate instruction-improvement requests.
`agents_loaded` and `options_loaded` distinguish successful empty discovery
from an unfinished or failed read; failed refreshes clear the runnable selection.
Host actions are `select_project`, `read_draft`, `update_draft`,
`select_agent`, `prepare_deployment`, `prepare_test`,
`submit_instruction_suggestion`. Their exact schemas are declared at runtime.
Suggestion payloads echo `session_id,panel_id,caller_binding,project_id,draft_id,
draft_revision,request_id,expires_at` from the queued request and add
`instructions`. There is deliberately no host action to sign in, create, run, Apply,
or initiate an improvement request.

Each panel has an independent 127.0.0.1 listener and random fragment capability.
Private routes require that capability, same-origin/Host checks, JSON bodies,
bounded input and an explicit route/method allowlist. Assets have strict CSP;
output is rendered as text, never HTML. Capability URLs must not be logged,
shared or persisted. Reload invalidates prior renderer continuity.
These checks do not replace backend tenant/client/project/ownership/policy/
version authorization. The workflow does not claim cryptographic click proof.

## Verification boundaries

`npm test` covers real loopback transport with synthetic host/MCP boundaries,
continuity and mutation readbacks, renderer behavior and export contents.
`npm run build` produces the standalone Vite UI. No Portal assets or APIs are
used. Source/contract tests are **not native-host OAuth certification**.

Before distribution, separately verify a clean Copilot App sign-in with no
CLI/manual MCP entry; Chat and Canvas must share the same staging connection.
Read back the exact created definition/version and stored response, including
a completed call for the expected read-only tool. Record Copilot App build and
result. Repeat on M365 Code and record its build/result separately; failure
blocks M365 distribution, not the Copilot App pilot. Native host, staging
OAuth, actual cloud tool execution and full backend E2E remain manual gates.
