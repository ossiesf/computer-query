import { copyFileSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Pyodide (Python for the browser) files the app needs; served from the app itself, never a CDN. */
const PYODIDE_FILES = ["pyodide.js", "pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const PYODIDE_DIR = resolve("node_modules/pyodide");

const CONTENT_TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".json": "application/json",
};

/** Serves Pyodide at /pyodide/ in dev, and copies it to dist/pyodide/ in the build. */
function pyodideFiles(): Plugin
{
  return {
    name: "pyodide-files",

    configureServer(server)
    {
      if (!existsSync(PYODIDE_DIR)) server.config.logger.warn("Pyodide isn't installed, so Python in answers won't run. Run `npm install`.");

      server.middlewares.use("/pyodide", (req, res, next) =>
      {
        const name = (req.url ?? "").replace(/^\//, "").split("?")[0];

        if (!PYODIDE_FILES.includes(name)) return next();

        if (!existsSync(join(PYODIDE_DIR, name)))
        {
          res.statusCode = 404;
          res.end("Pyodide isn't installed: run npm install");

          return;
        }

        res.setHeader("Content-Type", CONTENT_TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream");
        // The Python sandbox has no origin of its own, so it loads these as cross-origin requests (GitHub Pages sends the same header).
        res.setHeader("Access-Control-Allow-Origin", "*");
        createReadStream(join(PYODIDE_DIR, name)).pipe(res);
      });
    },

    // `vite preview` (the built-site tests): the same header, for the sandbox's cross-origin requests.
    configurePreviewServer(server)
    {
      server.middlewares.use("/pyodide", (_req, res, next) =>
      {
        res.setHeader("Access-Control-Allow-Origin", "*");
        next();
      });
    },

    writeBundle(options)
    {
      const out = join(options.dir ?? "dist", "pyodide");

      mkdirSync(out, { recursive: true });

      for (const name of PYODIDE_FILES)
      {
        if (existsSync(join(PYODIDE_DIR, name))) copyFileSync(join(PYODIDE_DIR, name), join(out, name));
      }
    },
  };
}

export default defineConfig(({ mode }) =>
{
  // `vite --mode e2e` swaps the real WebLLM library for a fake one,
  // so end-to-end tests run without a GPU or a model download.
  const alias: Record<string, string> =
    mode === "e2e" ? { "@mlc-ai/web-llm": "/tests/fixtures/webllm-fake.ts" } : {};

  return {
    // Relative asset paths so the build also works on GitHub Pages under /computer-query/.
    base: "./",
    resolve: { alias },
    plugins: [pyodideFiles()],
    server: { port: 5173 },
    // WebLLM (the in-browser model runtime) is a single ~5.5 MB chunk, loaded lazily. That is expected.
    // Four pages: the chat, Network, Compare and About.
    build: {
      chunkSizeWarningLimit: 6000,
      rollupOptions: { input: { main: resolve("index.html"), network: resolve("network.html"), compare: resolve("compare.html"), about: resolve("about.html") } },
    },
    test: {
      include: ["tests/unit/**/*.test.ts"],
      environment: "node",
    },
  };
});
