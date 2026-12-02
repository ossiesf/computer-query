/**
 * Page side of the Python runner: starts the sandbox (sandbox.ts), enforces the time limit, and
 * turns the results into CodeRun records. The decisions (what to run, what counts as a failure)
 * live in checks.ts.
 *
 * @module
 */
import { RUN_TIMEOUT_MS, capOutput, errorTail, missingModule, skipReason, type CodeBlockRef, type CodeRun } from "../checks";
import { sandboxPage, type BlockResult, type RunRequest, type SandboxMessage } from "./sandbox";

/** Runs Python from answers in a sandboxed frame and worker, with a time limit; loads Pyodide on first use. */
export class PythonRunner
{
  private frame: Promise<HTMLIFrameElement> | null = null;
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

    // Blocks run in order in one session: record how many ran before each, so the output can say so.
    const ran = toRun.map((block, i) => ({ ...toCodeRun(block, results[i]), ...(i > 0 && results[i] ? { after: i } : {}) }));

    return [...ran, ...runs].sort((a, b) => a.block - b.block);
  }

  /** Sends blocks into the sandbox and waits; removes the sandbox and reports a timeout if it takes too long. */
  private async send(blocks: string[]): Promise<(BlockResult | "timeout" | undefined)[]>
  {
    const frame = await (this.frame ??= this.startSandbox());
    const request: RunRequest = { id: this.nextId++, blocks };

    return new Promise((resolve, reject) =>
    {
      const onMessage = (event: MessageEvent<SandboxMessage>): void =>
      {
        // Only messages from our own sandbox, and only the reply to this request (or a worker failure).
        const data = event.data;

        if (event.source !== frame.contentWindow) return;
        if (!("workerError" in data) && (!("id" in data) || data.id !== request.id)) return;

        clearTimeout(timer);
        removeEventListener("message", onMessage);

        if ("workerError" in data)
        {
          this.stopSandbox();
          reject(new Error(`Python couldn't load: ${data.workerError}`));
        }
        else if ("loadError" in data) reject(new Error(`Python couldn't load: ${data.loadError}`));
        else resolve(data.results);
      };

      // The first run includes loading Python, so it gets extra time.
      const limit = RUN_TIMEOUT_MS * blocks.length + (this.loaded ? 0 : 60_000);
      const timer = setTimeout(() =>
      {
        // Too slow: removing the frame stops its worker; a new sandbox starts next time.
        removeEventListener("message", onMessage);
        this.stopSandbox();
        resolve(blocks.map(() => "timeout"));
      }, limit);

      addEventListener("message", onMessage);
      frame.contentWindow!.postMessage(request, "*");
    });
  }

  /** Adds the hidden sandbox frame and waits until it's ready for code. */
  private startSandbox(): Promise<HTMLIFrameElement>
  {
    const frame = document.createElement("iframe");

    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    frame.title = "Python sandbox";
    frame.srcdoc = sandboxPage(new URL("pyodide/", document.baseURI).href);

    return new Promise((resolve, reject) =>
    {
      const onReady = (event: MessageEvent<SandboxMessage>): void =>
      {
        if (event.source !== frame.contentWindow || !("ready" in event.data)) return;

        clearTimeout(timer);
        removeEventListener("message", onReady);
        resolve(frame);
      };

      // If the frame never starts, fail the run with a clear message instead of waiting forever.
      const timer = setTimeout(() =>
      {
        removeEventListener("message", onReady);
        frame.remove();
        this.frame = null;
        reject(new Error("Python couldn't load: the sandbox didn't start"));
      }, 10_000);

      addEventListener("message", onReady);
      document.body.append(frame);
    });
  }

  /** Removes the sandbox (and the worker inside it). */
  private stopSandbox(): void
  {
    const frame = this.frame;

    this.frame = null;
    this.loaded = false;
    void frame?.then((f) => f.remove());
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
