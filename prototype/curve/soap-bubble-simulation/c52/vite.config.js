import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../../..");
const classicModules = new Set([
  path.join(repoRoot, "map.js"),
  path.join(repoRoot, "report.js"),
]);

// Wrap classic browser/CJS root scripts (map.js, report.js) as ESM for Vite while Node imports them natively.
function classicScriptEsm() {
  return {
    name: "classic-script-esm",
    enforce: "pre",
    load(id) {
      const clean = id.split("?", 1)[0];
      if (!classicModules.has(clean)) return null;
      const code = fs.readFileSync(clean, "utf8");
      return `const module = { exports: {} };\n${code}\nexport default module.exports;\n`;
    },
  };
}

export default defineConfig({
  plugins: [classicScriptEsm(), react(), tailwindcss(), viteSingleFile()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      allow: [repoRoot],
    },
  },
  preview: {
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
