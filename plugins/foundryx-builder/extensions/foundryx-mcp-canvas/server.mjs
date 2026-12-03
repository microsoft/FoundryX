import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { BuilderError, object, requireThat, safeError } from "./contracts.mjs";

const types = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
};
const localRoutes = new Set(["/api/draft", "/api/input"]);
const routes = new Map([
    ["/api/liveness", (builder, input) => { object(input, []); return builder.liveness(); }],
    ["/api/login", (builder, body) => { object(body, []); return builder.login(); }],
    ["/api/refresh", (builder, body) => { object(body, []); return builder.refresh(); }],
    ["/api/project", (builder, body) => builder.selectProject(body)],
    ["/api/draft", (builder, body) => builder.updateDraft(body)],
    ["/api/new", (builder, body) => builder.newDraft(body)],
    ["/api/select", (builder, body) => builder.selectAgent(body)],
    ["/api/input", (builder, body) => builder.setTest(body)],
    ["/api/create", (builder, body) => builder.mutate("create", body)],
    ["/api/update", (builder, body) => builder.mutate("update", body)],
    ["/api/run", (builder, body) => builder.mutate("run", body)],
    ["/api/conversation/reset", (builder, body) => builder.resetConversation(body)],
    ["/api/sideload", (builder, body) => builder.prepareSideload(body)],
    ["/api/improve", (builder, body) => builder.improve(body)],
    ["/api/apply", (builder, body) => builder.applySuggestion(body)],
    ["/api/discard", (builder, body) => builder.discardSuggestion(body)],
    ["/api/attach", (builder, body) => { object(body, []); builder.clearLogin(); builder.reset(); return builder.view(); }],
]);

function cspHeader(styleNonce) {
    return `default-src 'none'; script-src 'self'; style-src 'self'${styleNonce ? ` 'nonce-${styleNonce}'` : ""}; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`;
}

function json(response, status, value) {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(value));
}

async function body(request) {
    requireThat(request.headers["content-type"]?.split(";")[0] === "application/json", "invalid_content_type", "JSON is required.");
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
        size += chunk.length;
        requireThat(size <= 131072, "body_too_large", "Request exceeds supported bounds.");
        chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new BuilderError("invalid_json", "Invalid JSON request."); }
}

export async function startServer(builder, assetRoot) {
    const token = randomBytes(32).toString("hex");
    const root = await realpath(assetRoot);
    let active = 0;
    const server = createServer(async (request, response) => {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Security-Policy", cspHeader());
        if (active >= 16) {
            json(response, 429, { error: { code: "busy", message: "Too many local requests. Wait for pending work." } });
            return;
        }
        active++;
        try {
            const origin = `http://127.0.0.1:${server.address().port}`;
            const url = new URL(request.url, origin);
            const navigation = request.method === "GET" && request.headers["sec-fetch-mode"] === "navigate"
                && ["document", "iframe", "frame"].includes(request.headers["sec-fetch-dest"]);
            requireThat(request.headers.host === new URL(origin).host && url.origin === origin
                && (!request.headers.origin || request.headers.origin === origin)
                && (request.headers["sec-fetch-site"] !== "cross-site" || navigation),
            "invalid_origin", "Only same-origin loopback requests are accepted.");
            if (url.pathname.startsWith("/api/")) {
                const capability = request.headers["x-foundryx-canvas"];
                requireThat(typeof capability === "string" && /^[a-f0-9]{64}$/.test(capability)
                    && timingSafeEqual(Buffer.from(capability), Buffer.from(token)),
                "invalid_capability", "Reopen this Canvas in Copilot.");
                if (url.pathname === "/api/state" && request.method === "GET") {
                    json(response, 200, builder.localState());
                    return;
                }
                if (url.pathname === "/api/sideload/download") {
                    requireThat(request.method === "POST", "method_not_allowed", "POST is required.");
                    const input = await body(request);
                    await builder.identity();
                    const archive = builder.getSideloadDownload(input);
                    response.writeHead(200, {
                        "Content-Type": "application/zip",
                        "Content-Disposition": `attachment; filename="${archive.filename}"`,
                        "Content-Length": String(archive.bytes.length),
                        "Cache-Control": "no-store",
                    });
                    response.end(archive.bytes);
                    return;
                }
                requireThat(routes.has(url.pathname), "route_not_allowed", "This route is not supported.");
                requireThat(request.method === "POST", "method_not_allowed", "POST is required.");
                const input = await body(request);
                if (!localRoutes.has(url.pathname) && url.pathname !== "/api/attach" && url.pathname !== "/api/liveness" && url.pathname !== "/api/login") {
                    await builder.identity();
                } else if (localRoutes.has(url.pathname)) {
                    requireThat(builder.state.connected, "connection_unavailable", "Sign in to FoundryX Builder in Copilot before editing.");
                }
                json(response, 200, await routes.get(url.pathname)(builder, input));
                return;
            }
            requireThat(["GET", "HEAD"].includes(request.method), "method_not_allowed", "Only asset reads are supported.");
            const path = await realpath(resolve(root, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`));
            const rel = relative(root, path);
            const extension = extname(path).toLowerCase();
            requireThat(rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep) && types[extension],
                "route_not_allowed", "This asset is not supported.");
            let contents = await readFile(path);
            if (extension === ".html") {
                const nonce = randomBytes(16).toString("base64");
                const html = contents.toString("utf8");
                requireThat(html.includes("</head>"), "invalid_asset", "Canvas HTML is missing its document head.");
                contents = Buffer.from(
                    html.replace("</head>", `  <meta name="foundryx-style-nonce" content="${nonce}" />\n  </head>`),
                    "utf8",
                );
                response.setHeader("Content-Security-Policy", cspHeader(nonce));
            }
            response.writeHead(200, { "Content-Type": types[extension] });
            response.end(request.method === "HEAD" ? undefined : contents);
        } catch (error) {
            const code = error.code;
            const status = ["invalid_origin", "invalid_capability"].includes(code) ? 403
                : ["ENOENT", "route_not_allowed", "sideload_not_prepared"].includes(code) ? 404
                    : code === "method_not_allowed" ? 405
                        : code === "stale_sideload" ? 409
                            : code === "body_too_large" ? 413 : error instanceof BuilderError ? 400 : 503;
            json(response, status, { error: safeError(error) });
        } finally { active--; }
    });
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    await new Promise((resolveListen, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolveListen);
    });
    server.unref();
    return {
        url: `http://127.0.0.1:${server.address().port}/#${token}`,
        close: async () => {
            builder.close();
            server.closeAllConnections();
            await new Promise(resolveClose => server.close(resolveClose));
        },
    };
}
