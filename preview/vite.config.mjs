// Local admin preview: npm run preview:admin, then open http://127.0.0.1:5184/admin
// Separate from the website's vite.config.ts on purpose. It reads no .env file and has no build step.
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { blockOutgoingConnections } from "./block-network.mjs";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const port = 5184;

const previewApi = {
  name: "chapter-admin-preview-api",
  apply: "serve",
  async configureServer(server) {
    blockOutgoingConnections();
    const { createPreviewApi } = await import("./server.mjs");
    console.log("Preparing sample data for the local admin preview…");
    const api = await createPreviewApi();
    server.httpServer?.once("close", () => void api.close());
    server.middlewares.use(async (req, res, next) => {
      const url = req.originalUrl ?? "/";
      if (url === "/") {
        res.writeHead(302, { Location: "/admin" }).end();
        return;
      }
      if (!/^\/(api|__preview)(\/|\?|$)/.test(url)) return next();
      try {
        const body = !["GET", "HEAD"].includes(req.method);
        const response = await api.handle(
          new Request(`http://${req.headers.host}${url}`, {
            method: req.method,
            headers: Object.entries(req.headers).flatMap(([k, v]) =>
              v === undefined ? [] : [[k, Array.isArray(v) ? v.join(", ") : v]],
            ),
            ...(body ? { body: Readable.toWeb(req), duplex: "half" } : {}),
          }),
        );
        res.statusCode = response.status;
        for (const [key, value] of response.headers) res.appendHeader(key, value);
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        console.error("Preview API:", error);
        res.writeHead(500, { "Content-Type": "application/json" }).end('{"error":"Preview error"}');
      }
    });
  },
};

export default defineConfig({
  root: path("."),
  envDir: false,
  publicDir: path("../public"),
  cacheDir: path("../node_modules/.vite-admin-preview"),
  resolve: { alias: { "@": path("../src") }, dedupe: ["react", "react-dom"] },
  plugins: [
    {
      name: "chapter-admin-preview-only-serves",
      config(_config, { command }) {
        if (command !== "serve") throw new Error("The local admin preview cannot be built.");
      },
    },
    react(),
    tailwindcss(),
    previewApi,
  ],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    fs: { allow: [path("..")], deny: [".env", ".env.*", "**/.git/**", "**/private-notes/**"] },
    headers: {
      // The browser may only talk to this preview.
      "Content-Security-Policy": `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:${port}; frame-ancestors 'none'; form-action 'self'`,
    },
  },
});
