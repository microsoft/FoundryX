export const PLUGIN = "foundryx-builder";
export const SERVER = "foundryx-builder";
export const CANVAS = "foundryx-mcp-canvas";
export const STAGING_URL = "https://foundryx-api-staging.redsea-0f4601f0.westus2.azurecontainerapps.io/mcp";
export const AUTH_ORIGIN = "https://login.microsoftonline.com";
export const PUBLIC_CLIENT = "f10975c5-880f-40a6-b23c-82e3d4bd3e82";
export const MANAGED_HARNESS = "microsoft_copilot_preview";
export const READ_TIMEOUT_MS = 120000;
export const MUTATION_TIMEOUT_MS = 270000;
export const SIDELOAD_URL_TTL_MS = 9 * 60 * 1000;
export const TOOLS = ["list_projects", "list_my_agents", "get_my_agent", "get_agent", "get_builder_options", "create_prompt_agent", "update_prompt_agent", "invoke_agent", "prepare_agent_package"];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const ZIP_FILENAME = /^[A-Za-z0-9._-]{1,200}\.zip$/;
export const SHA256 = /^[0-9a-f]{64}$/i;
export const LIMITS = Object.freeze({ name: 80, description: 1024, reference: 100, version: 100, instructions: 32768, detail_instructions: 524288, input: 32768, zip_base64: 524288, auth_url: 4096 });
export const RECOVERY_KEYS = ["request_id", "upstream_request_id", "conversation_id", "response_id", "project_id", "agent_id", "agent_version", "agent_name"];

export class BuilderError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.code = code;
        this.details = details;
    }
}

export function requireThat(condition, code = "invalid_input", message = "Invalid builder input.") {
    if (!condition) throw new BuilderError(code, message);
}

export function object(value, keys) {
    requireThat(value !== null && typeof value === "object" && !Array.isArray(value));
    if (keys) requireThat(Object.keys(value).every(key => keys.includes(key)));
    return value;
}

export function text(value, max = 32768, empty = false) {
    requireThat(typeof value === "string" && value.length <= max && (empty || value.trim().length > 0));
    return value;
}

export function id(value) {
    requireThat(typeof value === "string" && UUID.test(value));
    return value;
}

export function authorizationUrl(value) {
    requireThat(
        typeof value === "string" && value.length > 0 && value.length <= LIMITS.auth_url,
        "invalid_result", "The host returned an unsupported authorization URL.",
    );
    let parsed;
    try { parsed = new URL(value); }
    catch { throw new BuilderError("invalid_result", "The host returned an unsupported authorization URL."); }
    requireThat(
        parsed.protocol === "https:" && parsed.origin === AUTH_ORIGIN && !parsed.username && !parsed.password,
        "invalid_result", "The host returned an unsupported authorization URL.",
    );
    return parsed.toString();
}

export function argsFor(tool, input) {
    const keys = {
        list_projects: [],
        list_my_agents: ["project_id"],
        get_my_agent: ["project_id", "agent_id"],
        get_agent: ["project_id", "agent_id", "version"],
        get_builder_options: ["project_id"],
        create_prompt_agent: ["project_id", "name", "model_deployment", "instructions", "connection_id", "harness", "copilot_toolset_enabled"],
        update_prompt_agent: ["project_id", "agent_id", "expected_version", "name", "description", "model_deployment", "instructions", "connection_id", "harness", "copilot_toolset_enabled"],
        invoke_agent: ["project_id", "agent_id", "expected_version", "input", "conversation_id"],
        prepare_agent_package: ["project_id", "agent_id", "expected_version"],
    }[tool];
    requireThat(keys, "tool_not_allowed", "This tool is not supported.");
    object(input, tool === "list_projects" ? keys : [...keys, "expected_caller_binding"]);
    if (tool !== "list_projects") id(input.project_id);
    if (tool === "get_my_agent") id(input.agent_id);
    if (tool === "get_agent") {
        id(input.agent_id);
        if (input.version !== undefined && input.version !== null) text(input.version, LIMITS.version);
    }
    if (input.expected_caller_binding !== undefined) text(input.expected_caller_binding, 512);
    if (tool === "create_prompt_agent" || tool === "update_prompt_agent") {
        if (tool === "create_prompt_agent") {
            requireThat(typeof input.name === "string" && input.name.length <= LIMITS.name && NAME_PATTERN.test(input.name),
                "invalid_name", "Name must be 1–80 characters, start with a letter or digit, and contain only letters, digits, underscores or hyphens.");
        } else {
            id(input.agent_id);
            text(input.expected_version, LIMITS.version);
            text(input.name, LIMITS.name);
            if (input.description !== undefined) text(input.description, LIMITS.description, true);
        }
        text(input.model_deployment, LIMITS.reference);
        text(input.instructions, LIMITS.instructions);
        if (input.connection_id !== undefined) text(input.connection_id, LIMITS.reference);
        if (input.harness !== undefined && input.harness !== null) {
            requireThat(input.harness === MANAGED_HARNESS, "invalid_harness",
                `Harness must be ${MANAGED_HARNESS} or omitted.`);
        }
        if (input.copilot_toolset_enabled !== undefined && input.copilot_toolset_enabled !== null) {
            requireThat(typeof input.copilot_toolset_enabled === "boolean", "invalid_input",
                "copilot_toolset_enabled must be a boolean.");
            requireThat(input.harness === MANAGED_HARNESS, "invalid_harness",
                "copilot_toolset_enabled requires the Managed Copilot Harness.");
        }
    }
    if (tool === "invoke_agent") {
        id(input.agent_id);
        text(input.expected_version, LIMITS.version);
        text(input.input, LIMITS.input);
        if (input.conversation_id !== undefined) id(input.conversation_id);
    }
    if (tool === "prepare_agent_package") {
        id(input.agent_id);
        text(input.expected_version, LIMITS.version);
    }
    return input;
}

function array(value, project) {
    requireThat(Array.isArray(value) && value.length <= 1000, "invalid_result", "Discovery result is invalid or exceeds supported bounds.");
    return value.map(project);
}

export function agent(value) {
    object(value);
    return {
        id: id(value.id), name: text(value.name, 128), kind: text(value.kind, 64),
        version: value.version === null ? null : text(value.version, LIMITS.version), status: text(value.status, 128),
    };
}

export function agentDetail(value) {
    object(value);
    const base = agent(value);
    requireThat(typeof value.supported === "boolean", "invalid_result", "Agent detail is missing support status.");
    if (!value.supported) {
        return { ...base, supported: false, unsupported_reason: text(value.unsupported_reason, 512) };
    }
    const harness = value.harness === null || value.harness === undefined ? null : value.harness;
    requireThat(harness === null || harness === MANAGED_HARNESS, "invalid_result", "Agent detail returned an unsupported harness.");
    const copilotToolsetEnabled = value.copilot_toolset_enabled === undefined ? null : value.copilot_toolset_enabled;
    requireThat(
        copilotToolsetEnabled === null || (harness === MANAGED_HARNESS && typeof copilotToolsetEnabled === "boolean"),
        "invalid_result", "Agent detail returned an invalid Copilot toolset status.",
    );
    const duplicatable = value.duplicatable === undefined ? true : value.duplicatable;
    requireThat(typeof duplicatable === "boolean", "invalid_result", "Agent detail is missing duplication status.");
    const duplicateUnsupportedReason = duplicatable
        ? undefined
        : text(value.duplicate_unsupported_reason, 512);
    return {
        ...base,
        supported: true,
        ...(typeof value.description === "string" ? { description: text(value.description, LIMITS.description, true) } : {}),
        model_deployment: text(value.model_deployment, LIMITS.reference),
        instructions: text(value.instructions, LIMITS.detail_instructions, true),
        connection_id: value.connection_id === null || value.connection_id === undefined
            ? null : text(value.connection_id, LIMITS.reference),
        harness,
        copilot_toolset_enabled: copilotToolsetEnabled,
        duplicatable,
        ...(duplicateUnsupportedReason ? { duplicate_unsupported_reason: duplicateUnsupportedReason } : {}),
    };
}

export function resultFor(tool, value) {
    object(value);
    if (tool === "list_projects") return {
        caller_binding: text(value.caller_binding, 512),
        projects: array(value.projects, item => ({ id: id(item.id), display_name: text(item.display_name, 256) })),
    };
    if (tool === "list_my_agents") return { agents: array(value.agents, agent) };
    if (tool === "get_my_agent") return { agent: agentDetail(value.agent) };
    if (tool === "get_agent") {
        object(value.agent);
        return {
            agent: {
                id: id(value.agent.id),
                version: value.agent.version === null || value.agent.version === undefined
                    ? null : text(value.agent.version, LIMITS.version),
                description: value.agent.description === null || value.agent.description === undefined
                    ? "" : text(value.agent.description, LIMITS.description, true),
            },
        };
    }
    if (tool === "get_builder_options") {
        const label = item => ({ id: text(item.id, LIMITS.reference), display_name: text(item.display_name, 256) });
        const managedHarness = value.managed_harness === undefined
            ? { supported: false, copilot_toolset_allowed: false }
            : object(value.managed_harness, ["supported", "copilot_toolset_allowed"]);
        requireThat(
            typeof managedHarness.supported === "boolean"
            && typeof managedHarness.copilot_toolset_allowed === "boolean",
            "invalid_result", "Builder options are missing Managed Copilot Harness policy.",
        );
        return {
            models: array(value.models, label),
            connections: array(value.connections, label),
            managed_harness: {
                supported: managedHarness.supported,
                copilot_toolset_allowed: managedHarness.copilot_toolset_allowed,
            },
        };
    }
    if (tool === "create_prompt_agent" || tool === "update_prompt_agent") return { agent: agent(value.agent) };
    if (tool === "prepare_agent_package") {
        const publishing = value.publishing;
        requireThat(publishing !== null && typeof publishing === "object" && !Array.isArray(publishing),
            "invalid_result", "Sideload package result is missing publishing metadata.");
        requireThat(publishing.prepared === true, "invalid_result", "Sideload package was not prepared.");
        requireThat(
            typeof publishing.filename === "string" && publishing.filename.length <= 204
            && ZIP_FILENAME.test(publishing.filename) && !/^\.{1,2}\.zip$/.test(publishing.filename),
            "invalid_result", "Sideload package filename is invalid.",
        );
        requireThat(publishing.content_type === "application/zip",
            "invalid_result", "Sideload package content type is invalid.");
        requireThat(
            typeof publishing.zip_base64 === "string"
            && publishing.zip_base64.length > 0
            && publishing.zip_base64.length <= LIMITS.zip_base64
            && publishing.zip_base64.length % 4 === 0
            && /^[A-Za-z0-9+/]+={0,2}$/.test(publishing.zip_base64),
            "invalid_result", "Sideload package ZIP payload is invalid or exceeds supported bounds.",
        );
        requireThat(typeof publishing.sha256 === "string" && SHA256.test(publishing.sha256),
            "invalid_result", "Sideload package SHA-256 digest is invalid.");
        requireThat(typeof publishing.manifest_app_id === "string" && UUID.test(publishing.manifest_app_id),
            "invalid_result", "Sideload package manifest app ID is invalid.");
        requireThat(
            typeof publishing.agent_version === "string"
            && publishing.agent_version.trim().length > 0
            && publishing.agent_version.length <= LIMITS.version,
            "invalid_result", "Sideload package agent version is invalid.",
        );
        let bot = null;
        if (publishing.bot !== null && publishing.bot !== undefined) {
            requireThat(typeof publishing.bot === "object" && !Array.isArray(publishing.bot),
                "invalid_result", "Sideload package bot metadata is invalid.");
            requireThat(JSON.stringify(publishing.bot).length <= 4096,
                "invalid_result", "Sideload package bot metadata exceeds supported bounds.");
            bot = {};
            for (const [key, max] of [["arm_id", 1024], ["sku", 64], ["state", 64]]) {
                if (publishing.bot[key] !== undefined && publishing.bot[key] !== null) {
                    requireThat(typeof publishing.bot[key] === "string" && publishing.bot[key].length <= max,
                        "invalid_result", `Sideload package bot ${key} is invalid.`);
                    bot[key] = publishing.bot[key];
                }
            }
        }
        let downloadUrl = null;
        if (publishing.download_url !== undefined && publishing.download_url !== null) {
            requireThat(
                typeof publishing.download_url === "string"
                && publishing.download_url.length > 0
                && publishing.download_url.length <= 2048,
                "invalid_result", "Sideload package download URL is invalid.",
            );
            let parsed;
            try { parsed = new URL(publishing.download_url); }
            catch { throw new BuilderError("invalid_result", "Sideload package download URL is invalid."); }
            const isHttps = parsed.protocol === "https:";
            const isLoopbackHttp = parsed.protocol === "http:"
                && ["127.0.0.1", "localhost"].includes(parsed.hostname);
            requireThat(
                (isHttps || isLoopbackHttp)
                && parsed.pathname.startsWith("/mcp/downloads/")
                && !parsed.username
                && !parsed.password,
                "invalid_result", "Sideload package download URL is invalid.",
            );
            downloadUrl = parsed.toString();
        }
        return {
            publishing: {
                prepared: true,
                filename: publishing.filename,
                content_type: "application/zip",
                zip_base64: publishing.zip_base64,
                sha256: publishing.sha256.toLowerCase(),
                manifest_app_id: publishing.manifest_app_id,
                agent_version: publishing.agent_version,
                bot,
                ...(downloadUrl ? { download_url: downloadUrl } : {}),
            },
        };
    }
    requireThat(tool === "invoke_agent");
    const safeArray = input => {
        requireThat(Array.isArray(input) && input.length <= 1000, "invalid_result", "Invalid response details.");
        requireThat(JSON.stringify(input).length <= 262144, "invalid_result", "Response details exceed supported bounds.");
        return input;
    };
    return {
        output_text: text(value.output_text, 524288, true),
        citations: safeArray(value.citations), warnings: safeArray(value.warnings),
        tool_evidence: safeArray(value.tool_evidence),
        ...(value.conversation_id ? { conversation_id: text(value.conversation_id, 512) } : {}),
        ...(value.response_id ? { response_id: text(value.response_id, 512) } : {}),
    };
}

export function safeError(error) {
    return {
        code: error instanceof BuilderError ? error.code : "host_unavailable",
        message: error instanceof BuilderError ? error.message : "The Copilot connection is unavailable. Reconnect in the host.",
        ...(error instanceof BuilderError ? error.details : {}),
    };
}
