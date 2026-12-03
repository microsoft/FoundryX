import { execFile } from "node:child_process";
import {
    BuilderError, MUTATION_TIMEOUT_MS, PLUGIN, READ_TIMEOUT_MS, RECOVERY_KEYS, SERVER, STAGING_URL,
    argsFor, authorizationUrl, object, requireThat, resultFor, text,
} from "./contracts.mjs";

export async function openSystemBrowser(url, { platform = process.platform, execFileImpl = execFile } = {}) {
    const safeUrl = authorizationUrl(url);
    const [command, args, options] = platform === "darwin"
        ? ["open", [safeUrl], { timeout: 10000 }]
        : platform === "win32"
            ? [
                "powershell.exe",
                ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Start-Process -FilePath $env:FOUNDRYX_AUTH_URL"],
                { env: { ...process.env, FOUNDRYX_AUTH_URL: safeUrl }, timeout: 10000, windowsHide: true },
            ]
            : ["xdg-open", [safeUrl], { timeout: 10000 }];
    try {
        await new Promise((resolve, reject) => {
            execFileImpl(command, args, options, error => {
                if (error) reject(error);
                else resolve();
            });
        });
    } catch {
        throw new BuilderError(
            "browser_open_failed",
            "Could not open your system browser automatically. Copy the Microsoft sign-in link below and open it in your browser.",
        );
    }
}

async function bounded(operation, timeout) {
    let timer;
    let active = true;
    try {
        return await Promise.race([
            operation(() => active),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    active = false;
                    reject(new BuilderError("timeout", "The host request timed out."));
                }, timeout);
            }),
        ]);
    } finally { active = false; clearTimeout(timer); }
}

export class McpClient {
    constructor(session, { timeout, readTimeout = timeout ?? READ_TIMEOUT_MS, mutationTimeout = timeout ?? MUTATION_TIMEOUT_MS } = {}) {
        this.session = session;
        this.readTimeout = readTimeout;
        this.mutationTimeout = mutationTimeout;
        this._syncedConnection = null;
    }

    async _refreshToolCatalog() {
        if (typeof this.session.rpc?.tools?.initializeAndValidate === "function") {
            await this.session.rpc.tools.initializeAndValidate();
        }
    }

    async _verifiedEntry({ requireConnected = true } = {}) {
        const configured = await this.session.rpc.mcp.listConfigured();
        const owned = configured.servers.filter(server => server.source === "plugin" && server.sourcePlugin === PLUGIN);
        requireThat(owned.length === 1 && owned[0].name === SERVER && owned[0].enabled === true,
            "connection_unavailable", "Enable the single FoundryX Builder MCP entry supplied by this plugin in Copilot.");
        const live = (await this.session.rpc.mcp.list()).servers.filter(server => server.name === SERVER);
        if (live.length !== 1 || live[0].status !== "connected") {
            this._syncedConnection = null;
        }
        requireThat(
            live.length === 1 && live[0].source === "plugin" && live[0].sourcePlugin === PLUGIN
            && live[0].url === STAGING_URL && (!requireConnected || live[0].status === "connected"),
            "connection_unavailable", "Sign in to the plugin-owned FoundryX Builder entry in Copilot. No alternate connection will be used.",
        );
        return {
            live: live[0],
            connection: JSON.stringify([SERVER, owned[0].sourcePluginVersion, live[0].owned?.installationId, live[0].url]),
        };
    }

    async connection() {
        return (await this._verifiedEntry({ requireConnected: true })).connection;
    }

    async login() {
        this._syncedConnection = null;
        return bounded(async active => {
            const entry = await this._verifiedEntry({ requireConnected: false });
            if (entry.live.status === "connected") return { status: "already_connected" };
            requireThat(
                typeof this.session.rpc?.mcp?.oauth?.login === "function",
                "login_unsupported",
                "This Copilot host does not support in-Canvas OAuth sign-in. Sign in to the foundryx-builder MCP entry in your host's MCP settings.",
            );
            requireThat(active(), "timeout", "The host request expired before sign-in.");
            const raw = await this.session.rpc.mcp.oauth.login({
                serverName: SERVER,
                clientName: "FoundryX Builder",
                callbackSuccessMessage: "Signed in to FoundryX Builder. You can return to Copilot now.",
            });
            if (raw === undefined || raw === null) return { status: "authenticated" };
            requireThat(
                typeof raw === "object" && !Array.isArray(raw),
                "invalid_result", "The host returned an invalid sign-in response.",
            );
            if (raw.authorizationUrl === undefined || raw.authorizationUrl === null) {
                return { status: "authenticated" };
            }
            return { status: "browser_required", authorization_url: authorizationUrl(raw.authorizationUrl) };
        }, this.readTimeout);
    }

    async call(tool, input = {}, expectedCaller) {
        if (expectedCaller !== undefined) input = { ...input, expected_caller_binding: text(expectedCaller, 512) };
        argsFor(tool, input);
        const mutation = ["create_prompt_agent", "update_prompt_agent", "invoke_agent", "prepare_agent_package"].includes(tool);
        let submitted = false;
        const preparing = Date.now();
        try {
            return await bounded(async active => {
                const connection = await this.connection();
                if (this._syncedConnection !== connection) {
                    await this._refreshToolCatalog();
                    this._syncedConnection = connection;
                }
                let metadata = await this.session.rpc.tools.getCurrentMetadata();
                let matches = (metadata.tools || []).filter(item => item.mcpServerName === SERVER && item.mcpToolName === tool);
                if (matches.length === 0 && typeof this.session.rpc?.tools?.initializeAndValidate === "function") {
                    await this._refreshToolCatalog();
                    metadata = await this.session.rpc.tools.getCurrentMetadata();
                    matches = (metadata.tools || []).filter(item => item.mcpServerName === SERVER && item.mcpToolName === tool);
                }
                requireThat(matches.length === 1, "tool_unavailable", "The required tool is not uniquely available from the plugin-owned entry.");
                requireThat(await this.connection() === connection, "connection_changed", "The MCP connection changed.");
                requireThat(active(), "timeout", "The host request expired before execution.");
                requireThat(Date.now() - preparing < 20000, "timeout", "Host preparation expired before tool execution.");
                submitted = true;
                let raw = await this.session.rpc.tools.execute({ name: matches[0].name, arguments: input });
                object(raw);
                if (
                    !mutation
                    && raw.resultType === "failure"
                    && !raw.structuredContent
                    && typeof raw.textResultForLlm === "string"
                    && raw.textResultForLlm.includes("MCP tool catalog changed")
                    && typeof this.session.rpc?.tools?.initializeAndValidate === "function"
                ) {
                    await this._refreshToolCatalog();
                    const refreshed = await this.session.rpc.tools.getCurrentMetadata();
                    const refreshedMatches = (refreshed.tools || []).filter(item => item.mcpServerName === SERVER && item.mcpToolName === tool);
                    requireThat(refreshedMatches.length === 1, "tool_unavailable", "The required tool is not uniquely available from the plugin-owned entry.");
                    requireThat(await this.connection() === connection, "connection_changed", "The MCP connection changed.");
                    requireThat(active(), "timeout", "The host request expired before execution.");
                    raw = await this.session.rpc.tools.execute({ name: refreshedMatches[0].name, arguments: input });
                    object(raw);
                }
                if (["timeout", "rejected", "denied"].includes(raw.resultType) && !raw.structuredContent?.error) {
                    throw new BuilderError(raw.resultType === "timeout" ? "timeout" : "host_rejected",
                        "The host did not complete this tool request.");
                }
                let value = raw.structuredContent;
                // Older hosts preserve the MCP envelope in the canonical model-facing text.
                if (!value && typeof raw.textResultForLlm === "string") {
                    requireThat(raw.textResultForLlm.length <= 1048576, "invalid_result", "The tool result exceeds supported bounds.");
                    let envelope;
                    try { envelope = JSON.parse(raw.textResultForLlm); }
                    catch { throw new BuilderError("invalid_result", "The host did not preserve a structured MCP result."); }
                    object(envelope);
                    value = envelope.structuredContent;
                    if (envelope.isError === true) raw.isError = true;
                }
                if (raw.resultType === "failure" && !value?.error) {
                    throw new BuilderError("invalid_result", "The host failed without a structured domain error.");
                }
                requireThat(value && JSON.stringify(value).length <= 1048576, "invalid_result", "The host did not return a bounded structured MCP result.");
                if (expectedCaller !== undefined) {
                    requireThat(value.caller_binding === expectedCaller, "caller_changed",
                        "The tool result belongs to a different caller. Refresh Canvas; a submitted operation may still have completed.");
                }
                if (raw.isError === true || (raw.resultType && raw.resultType !== "success") || value.error) {
                    const error = object(value.error);
                    throw new BuilderError(text(error.code, 128), text(error.message, 2048),
                        Object.fromEntries(RECOVERY_KEYS.filter(key => error[key]).map(key => [key, text(error[key], 512)])));
                }
                return { data: resultFor(tool, value), connection };
            }, mutation ? this.mutationTimeout : this.readTimeout);
        } catch (error) {
            if (mutation && submitted && (!(error instanceof BuilderError)
                || ["timeout", "host_rejected", "invalid_result", "invalid_input"].includes(error.code))) {
                throw new BuilderError("outcome_unknown", "Outcome unknown. Do not retry automatically. Refresh My agents to reconcile a create; inspect publishing status for sideloading, or use an authorized conversation read for a run.");
            }
            throw error;
        }
    }

    async identity() {
        const { data, connection } = await this.call("list_projects");
        return { ...data, connection };
    }
}
