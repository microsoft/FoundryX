import { Builder } from "./builder.mjs";
import { CANVAS, LIMITS, requireThat, object } from "./contracts.mjs";
import { McpClient } from "./mcp-client.mjs";
import { startServer } from "./server.mjs";

const string = { type: "string" };
const schema = properties => ({ type: "object", properties, additionalProperties: false, required: Object.keys(properties) });
const draftRef = { draft_id: string, revision: { type: "integer", minimum: 0 } };
const version = { type: "string", minLength: 1, maxLength: LIMITS.version };
const runRef = { agent_id: string, expected_version: version, input: { type: "string", minLength: 1, maxLength: LIMITS.input } };
const sideloadRef = { agent_id: string, expected_version: version };
const suggestionRef = {
    session_id: string, panel_id: string, caller_binding: string, project_id: string,
    draft_id: string, draft_revision: { type: "integer", minimum: 0 }, request_id: string,
    expires_at: { type: "number" }, instructions: { type: "string", minLength: 1, maxLength: LIMITS.instructions },
};

export async function startHost({ joinSession, createCanvas, assetRoot, openBrowser }) {
    const panels = new Map();
    let session;
    function panel(ctx) {
        const entry = panels.get(ctx.instanceId);
        requireThat(session && ctx.sessionId === session.sessionId && ctx.canvasId === CANVAS
            && entry && entry.extensionId === ctx.extensionId, "wrong_panel", "The owning session and open panel must match.");
        return entry.builder;
    }
    const action = (name, description, inputSchema, handler) => ({
        name, description, inputSchema,
        handler: async ctx => {
            const builder = panel(ctx);
            await builder.identity();
            return handler(builder, ctx.input ?? {});
        },
    });
    const declaration = {
        id: CANVAS,
        displayName: "FoundryX Builder",
        description: "Build and test Managed Copilot Harness and plain FoundryX Prompt Agents. Preparation never deploys or runs; the user confirms in Canvas.",
        inputSchema: { type: "null" },
        actions: [
            action("select_project", "Select an available project and list my agents.", schema({ project_id: string }), (b, i) => b.selectProject(i)),
            action("read_draft", "Read the current draft and exact revision.", schema({}), (b, i) => { object(i, []); return b.snapshot(); }),
            action("update_draft", "Edit only the current draft; never deploy.", schema({
                ...draftRef, changes: { type: "object", additionalProperties: false, properties: {
                    name: { type: "string", maxLength: LIMITS.name },
                    model_deployment: { type: "string", maxLength: LIMITS.reference },
                    instructions: { type: "string", maxLength: LIMITS.instructions },
                    connection_id: { type: "string", maxLength: LIMITS.reference },
                    copilot_toolset_enabled: { type: "boolean" },
                } },
            }), (b, i) => b.updateDraft(i)),
            action("prepare_deployment", "Prepare the displayed draft for a user Create & deploy or Redeploy click; does not execute.", schema(draftRef), (b, i) => b.prepare("create", i)),
            action("select_agent", "Select an owned agent version for inspection; only known versions may run.", schema({ agent_id: string, version: { type: ["string", "null"], maxLength: LIMITS.version } }), (b, i) => b.selectAgent(i)),
            action("prepare_test", "Display the exact test input and prepare a user Run agent click; does not execute.", schema(runRef), (b, i) => {
                b.setTest({ input: i.input });
                return b.prepare("run", i);
            }),
            action("prepare_sideload", "Prepare the selected agent version for a user Publish click in Canvas; does not execute.", schema(sideloadRef), (b, i) => b.prepare("sideload", i)),
            action("submit_instruction_suggestion", "Return one suggestion for an outstanding user-clicked request; the user must Apply.", schema(suggestionRef), (b, i) => b.acceptSuggestion(i)),
        ],
        open: async ctx => {
            requireThat(session && ctx.sessionId === session.sessionId && ctx.canvasId === CANVAS, "wrong_session", "Wrong Canvas session.");
            if (panels.has(ctx.instanceId)) await panels.get(ctx.instanceId).server.close();
            const builder = new Builder({
                client: new McpClient(session), sessionId: ctx.sessionId, panelId: ctx.instanceId,
                send: message => session.send(message),
                ...(openBrowser ? { openBrowser } : {}),
            });
            const server = await startServer(builder, assetRoot);
            panels.set(ctx.instanceId, { builder, server, extensionId: ctx.extensionId });
            return { title: "FoundryX Builder", status: "Copilot-managed connection", url: server.url };
        },
        onClose: async ctx => {
            panel(ctx);
            const entry = panels.get(ctx.instanceId);
            panels.delete(ctx.instanceId);
            await entry.server.close();
        },
    };
    session = await joinSession({ canvases: [createCanvas(declaration)] });
    return {
        close: async () => {
            await Promise.all([...panels.values()].map(entry => entry.server.close()));
            panels.clear();
        },
    };
}
