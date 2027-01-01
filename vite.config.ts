import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { recordBrowserPackages } from "./scripts/shipped-packages.ts";

const serverSettings = [
  "APP_ORIGIN",
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "DATABASE_URL_AUTH",
  "DATABASE_URL_ADMIN",
];

const loadServerSettings: Plugin = {
  name: "chapter-server-development-environment",
  apply: "serve",
  config(_config, { mode }) {
    const values = loadEnv(mode, process.cwd(), "");
    for (const key of serverSettings) if (values[key]) process.env[key] = values[key];
  },
};

export default defineConfig(({ command }) => ({
  css: { transformer: "lightningcss" },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["react", "react-dom"],
  },
  server: { port: 8080 },
  plugins: [
    tailwindcss(),
    tanstackStart({
      importProtection: {
        behavior: "error",
        client: { files: ["**/server/**"], specifiers: ["server-only"] },
      },
    }),
    command === "build" && nitro({ defaultPreset: "cloudflare-module" }),
    react(),
    recordBrowserPackages(),
    loadServerSettings,
  ],
}));
