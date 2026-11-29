/**
 * Runs Python in a background worker with Pyodide, so a slow loop never freezes the page.
 * The main thread stops this worker if a run takes too long (see pythonRunner.ts).
 * Code from the model gets no network: fetch and friends are removed once Pyodide has loaded.
 *
 * @module
 */
import type { PyodideInterface } from "pyodide";

/** A request to the worker: blocks to run in order, and where Pyodide's files are. */
export interface RunRequest
{
  id: number;
  indexURL: string;
  /** Run in order in one fresh namespace, so later blocks can use earlier ones. */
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

/** The worker's reply: results per block, or why Python couldn't load. */
export type RunResponse = { id: number; results: BlockResult[] } | { id: number; loadError: string };

let pyodide: Promise<PyodideInterface> | null = null;

async function load(indexURL: string): Promise<PyodideInterface>
{
  const { loadPyodide } = (await import(/* @vite-ignore */ `${indexURL}pyodide.mjs`)) as typeof import("pyodide");
  const py = await loadPyodide({ indexURL });

  // No network for model-written code (Pyodide's own files are already loaded).
  const scope = self as unknown as Record<string, unknown>;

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
}

self.onmessage = async (event: MessageEvent<RunRequest>) =>
{
  const { id, indexURL, blocks } = event.data;

  try
  {
    pyodide ??= load(indexURL);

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
    postMessage({ id, results } satisfies RunResponse);
  }
  catch (e)
  {
    pyodide = null;
    postMessage({ id, loadError: e instanceof Error ? e.message : String(e) } satisfies RunResponse);
  }
};
