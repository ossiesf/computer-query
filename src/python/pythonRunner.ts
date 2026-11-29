/**
 * Main-thread side of the Python runner: starts the worker, enforces the time limit, and turns
 * the worker's results into CodeRun records. The decisions (what to run, what counts as a
 * failure) live in checks.ts.
 *
 * @module
 */
import { RUN_TIMEOUT_MS, capOutput, errorTail, missingModule, skipReason, type CodeBlockRef, type CodeRun } from "../checks";
import type { BlockResult, RunRequest, RunResponse } from "./pythonWorker";

/** Runs Python from answers in a background worker with a time limit; loads Pyodide on first use. */
export class PythonRunner
{
  private worker: Worker | null = null;
  private nextId = 1;
  private loaded = false;

  /** Called once while Python downloads for the first time (≈10 MB), for a status message. */
  onFirstLoad: (() => void) | null = null;

  /**
   * Runs the blocks in order in one fresh namespace. Blocks that can't run here are skipped with a
   * reason; a crash stops the blocks after it; a run past the time limit is stopped.
   */
  async run(blocks: readonly CodeBlockRef[]): Promise<CodeRun[]>
  {
    // Decide what to run; anything after a block that can't run is skipped too (it may depend on it).
    const runs: CodeRun[] = [];
    const toRun: CodeBlockRef[] = [];

    for (const block of blocks)
    {
      const reason = runs.length > 0 ? "an earlier block couldn't run" : skipReason(block.code);

      if (reason) runs.push({ block: block.block, status: "skipped", output: "", note: reason });
      else toRun.push(block);
    }

    if (toRun.length === 0) return runs;

    if (!this.loaded) this.onFirstLoad?.();

    const results = await this.send(toRun.map((b) => b.code));

    this.loaded = true;

    return [...toRun.map((block, i) => toCodeRun(block, results[i])), ...runs].sort((a, b) => a.block - b.block);
  }

  /** Sends blocks to the worker and waits; stops the worker and reports a timeout if it takes too long. */
  private send(blocks: string[]): Promise<(BlockResult | "timeout" | undefined)[]>
  {
    const worker = (this.worker ??= new Worker(new URL("./pythonWorker.ts", import.meta.url), { type: "module" }));
    const request: RunRequest = { id: this.nextId++, indexURL: new URL("pyodide/", document.baseURI).href, blocks };

    return new Promise((resolve, reject) =>
    {
      // The first run includes loading Python, so it gets extra time.
      const limit = RUN_TIMEOUT_MS * blocks.length + (this.loaded ? 0 : 60_000);
      const timer = setTimeout(() =>
      {
        // A run that's too slow: stop the worker (a new one starts next time) and report a timeout.
        worker.terminate();
        this.worker = null;
        this.loaded = false;
        resolve(blocks.map(() => "timeout"));
      }, limit);

      worker.onmessage = (event: MessageEvent<RunResponse>) =>
      {
        if (event.data.id !== request.id) return;

        clearTimeout(timer);
        if ("loadError" in event.data) reject(new Error(`Python couldn't load: ${event.data.loadError}`));
        else resolve(event.data.results);
      };

      worker.postMessage(request);
    });
  }
}

function toCodeRun(block: CodeBlockRef, result: BlockResult | "timeout" | undefined): CodeRun
{
  if (result === "timeout") return { block: block.block, status: "timeout", output: "", note: "stopped after 5 seconds" };
  if (!result) return { block: block.block, status: "skipped", output: "", note: "an earlier block crashed" };

  const output = capOutput(result.output);

  if (result.ok) return { block: block.block, status: "ok", output, ms: result.ms };

  const missing = missingModule(result.error ?? "");
  const error = errorTail(result.error ?? "");

  return missing
    ? { block: block.block, status: "unsupported", output, note: `needs ${missing}, which isn't available here`, ms: result.ms }
    : { block: block.block, status: "error", output, error, ms: result.ms };
}
