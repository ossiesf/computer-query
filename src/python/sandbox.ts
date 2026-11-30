/**
 * The sandbox that Python from answers runs in. Code written by a model (or edited by you) is
 * untrusted, so the browser itself walls it off instead of a list of blocked functions:
 *
 * - **A sandboxed frame with no origin of its own** (`sandbox="allow-scripts"`, no
 *   `allow-same-origin`): it can't read or change this site's storage (saved chat, downloaded
 *   models, dev records) or the page.
 * - **A Content Security Policy** in that frame, inherited by the worker it starts and any worker
 *   that starts: network requests and scripts are allowed only from the app's own Pyodide folder.
 *   Nothing can be sent anywhere else, whichever browser API tries.
 * - **A worker** inside the frame runs Pyodide, so a slow loop never freezes the page; the page
 *   stops it by removing the frame (see pythonRunner.ts).
 *
 * `frameMain` and `workerMain` run inside the sandbox. They are turned into source text with
 * `toString()`, so they must not use anything from outside their own bodies, and must not use
 * `import()` (the bundler wraps it in a helper from outside). Check the built site, not only dev.
 *
 * @module
 */
import type { loadPyodide as loadPyodideType, PyodideInterface } from "pyodide";

/** A request into the sandbox: blocks to run in order, in one fresh namespace, so later blocks can use earlier ones. */
export interface RunRequest
{
  id: number;
  blocks: string[];
}

/** What one block printed, or its error, and how long it took. */
export interface BlockResult
{
  ok: boolean;
  output: string;
  error?: string;
  ms: number;
}

/**
 * The sandbox's replies: `ready` once the frame has started; results per block, or why Python
 * couldn't load; `workerError` if the worker itself failed.
 */
export type SandboxMessage =
  | { ready: true }
  | { id: number; results: BlockResult[] }
  | { id: number; loadError: string }
  | { workerError: string };

/**
 * The sandbox page (an iframe `srcdoc`) for Pyodide served at `indexURL` (absolute, ending in "/").
 * The policy allows scripts and connections only to `indexURL`, inline script for the frame's own
 * start-up code, workers only from blob URLs (the Python worker), and WebAssembly.
 */
export function sandboxPage(indexURL: string): string
{
  const pyodide = cspSource(indexURL);
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'wasm-unsafe-eval' ${pyodide}`,
    `connect-src ${pyodide}`,
    "worker-src blob:",
  ].join("; ");
  const workerSource = `(${workerMain.toString()})(${JSON.stringify(indexURL)});`;
  const start = `(${frameMain.toString()})(${JSON.stringify(workerSource)});`;

  // "<" is escaped so nothing in the code can close the script tag early.
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><script>${start.replace(/</g, "\\u003c")}</script>`;
}

/** A URL as a CSP source: the scheme, host and path, without query or hash. */
function cspSource(url: string): string
{
  const { origin, pathname } = new URL(url);

  return `${origin}${pathname}`;
}

/**
 * Runs in the frame: starts the Python worker from its source text and passes messages between it and the page.
 * A classic worker, not a module worker: module workers from a blob don't start in a frame without an origin.
 */
function frameMain(workerSource: string): void
{
  const blob = new Blob([workerSource], { type: "text/javascript" });
  const worker = new Worker(URL.createObjectURL(blob));

  worker.onmessage = (event) => parent.postMessage(event.data, "*");
  worker.onerror = (event) => parent.postMessage({ workerError: event.message || "the Python worker failed" }, "*");
  addEventListener("message", (event) =>
  {
    if (event.source === parent) worker.postMessage(event.data);
  });
  parent.postMessage({ ready: true }, "*");
}

/** Runs in the worker: loads Pyodide from `indexURL` once, then runs each request's blocks in a fresh namespace. */
function workerMain(indexURL: string): void
{
  let pyodide: Promise<PyodideInterface> | null = null;

  const load = async (): Promise<PyodideInterface> =>
  {
    // importScripts, not import(): bundlers rewrite import() with helpers that don't exist in here.
    const scope = self as unknown as Record<string, unknown> & { importScripts: (url: string) => void; loadPyodide: typeof loadPyodideType };

    scope.importScripts(`${indexURL}pyodide.js`);

    const py = await scope.loadPyodide({ indexURL });

    // Belt and braces: the sandbox's policy already blocks other hosts; this gives a clear message.
    for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts"])
    {
      scope[name] = () =>
      {
        throw new Error("Network access is turned off for code run by Computer Query.");
      };
    }

    // input() can't work without a keyboard prompt; say so instead of hanging.
    py.runPython(`
import builtins
def _no_input(*args, **kwargs):
    raise RuntimeError("input() isn't available here: there's no keyboard prompt")
builtins.input = _no_input
`);

    return py;
  };

  self.onmessage = async (event: MessageEvent<RunRequest>) =>
  {
    const { id, blocks } = event.data;

    try
    {
      pyodide ??= load();

      const py = await pyodide;
      const namespace = py.globals.get("dict")();
      const results: BlockResult[] = [];

      for (const code of blocks)
      {
        // Capture what this block prints.
        let output = "";

        py.setStdout({ batched: (text: string) => (output += `${text}\n`) });
        py.setStderr({ batched: (text: string) => (output += `${text}\n`) });

        const started = performance.now();

        try
        {
          await py.runPythonAsync(code, { globals: namespace });
          results.push({ ok: true, output, ms: Math.round(performance.now() - started) });
        }
        catch (e)
        {
          results.push({ ok: false, output, error: e instanceof Error ? e.message : String(e), ms: Math.round(performance.now() - started) });
          break; // later blocks may depend on this one
        }
      }

      namespace.destroy();
      postMessage({ id, results });
    }
    catch (e)
    {
      pyodide = null;
      postMessage({ id, loadError: e instanceof Error ? e.message : String(e) });
    }
  };
}
