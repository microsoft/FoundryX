import { fileURLToPath } from "node:url";
import { createCanvas, joinSession } from "@github/copilot-sdk/extension";
import { startHost } from "./host.mjs";

await startHost({
    joinSession, createCanvas,
    assetRoot: fileURLToPath(new URL("../../dist/public/", import.meta.url)),
});
