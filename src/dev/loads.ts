/**
 * Model loads in dev mode: timing each phase of a load (download, copy to GPU, shader compile)
 * from WebLLM's progress text, and the saved load records with their CSV export.
 * The timer is pure; records live in IndexedDB and never leave the browser.
 *
 * @module
 */
import type { DeviceInfo, Precision } from "../types";
import { devStore } from "./devDb";

// ---------- Timing a load ----------

/** The phases of a model load, as WebLLM's progress messages reveal them. */
export type LoadPhase = "download" | "cacheToGpu" | "shaders" | "done";

export const PHASE_LABELS: Record<Exclude<LoadPhase, "done">, string> = {
  download: "download",
  cacheToGpu: "cache→GPU",
  shaders: "shaders",
};

/** WebLLM reports progress as text; the prefix identifies the phase. */
export function phaseOf(progressText: string): LoadPhase | null
{
  if (progressText.startsWith("Fetching param cache")) return "download";
  if (progressText.startsWith("Loading model from cache")) return "cacheToGpu";
  if (progressText.startsWith("Loading GPU shader modules")) return "shaders";
  if (progressText.startsWith("Finish loading")) return "done";

  return null;
}

/** A finished load's times: total and per phase, in milliseconds. */
export interface LoadTiming
{
  totalMs: number;
  firstProgressMs: number | null;
  downloadMs?: number;
  cacheToGpuMs?: number;
  shadersMs?: number;
  downloadedMB: number | null;
}

/** Elapsed time so far, and per phase, while a load is running. */
export interface LoadSnapshot extends LoadTiming
{
  /** The phase in progress right now. */
  current: LoadPhase | null;
}

/** Times a model load by phase, from WebLLM's progress messages. */
export class LoadTimer
{
  private readonly startedAt: number;
  private readonly phaseStarts = new Map<LoadPhase, number>();
  private downloadedMB: number | null = null;

  /** Starts timing a load. @param now - Clock in milliseconds; replaceable in tests. */
  constructor(private readonly now: () => number = () => performance.now())
  {
    this.startedAt = now();
  }

  /** Feeds a WebLLM progress message in; moves to the next phase when the message changes kind. */
  onProgress(text: string): void
  {
    const phase = phaseOf(text);

    if (phase && !this.phaseStarts.has(phase)) this.phaseStarts.set(phase, this.now() - this.startedAt);

    const mb = text.match(/(\d+)MB fetched/);

    if (mb) this.downloadedMB = Number(mb[1]);
  }

  /** Each phase lasts until the next one starts (or until now). */
  snapshot(): LoadSnapshot
  {
    const totalMs = Math.round(this.now() - this.startedAt);
    const ordered = [...this.phaseStarts.entries()].sort((a, b) => a[1] - b[1]);
    const timing: LoadSnapshot = {
      totalMs,
      firstProgressMs: ordered.length ? Math.round(ordered[0][1]) : null,
      downloadedMB: this.downloadedMB,
      current: ordered.length ? ordered[ordered.length - 1][0] : null,
    };

    ordered.forEach(([phase, start], i) =>
    {
      if (phase === "done") return;

      const end = ordered[i + 1]?.[1] ?? totalMs;

      timing[`${phase}Ms`] = Math.round(end - start);
    });

    return timing;
  }

  /** Ends timing and returns the totals per phase. */
  finish(): LoadTiming
  {
    const { current: _current, ...timing } = this.snapshot();

    return timing;
  }
}

// ---------- Load records ----------

/** One model load as stored in dev mode: model, cold/warm, phase timings, device, outcome. */
export interface LoadRecord extends LoadTiming
{
  id?: number;
  ts: string;
  appVersion: string;
  trigger: "manual" | "auto";
  model: string;
  prec: Precision;
  contextWindow: number;
  /** True if the weights had to be downloaded; null if unknown. */
  cold: boolean | null;
  ok: boolean;
  error: string | null;
  gpu: string | null;
  f16: boolean | null;
  maxBufferMB: number | null;
  ramGB: number | null;
  cores: number | null;
  mobile: boolean | null;
  fallback: boolean | null;
  userAgent: string;
}

/** The device facts saved with each load record (flattened for the table and CSV). */
export function deviceFields(device: DeviceInfo)
{
  if (!device.webgpu)
  {
    return { gpu: null, f16: null, maxBufferMB: null, ramGB: null, cores: null, mobile: null, fallback: null };
  }

  return {
    gpu: device.gpu,
    f16: device.f16,
    maxBufferMB: device.maxBufferMB,
    ramGB: device.ramGB ?? null,
    cores: device.cores ?? null,
    mobile: device.mobile,
    fallback: device.fallback,
  };
}

export const loadLog = devStore<LoadRecord>("loads");

export const CSV_COLUMNS: (keyof LoadRecord)[] = [
  "id", "ts", "appVersion", "trigger", "model", "prec", "contextWindow", "cold", "ok", "error",
  "totalMs", "firstProgressMs", "downloadMs", "cacheToGpuMs", "shadersMs", "downloadedMB",
  "gpu", "f16", "maxBufferMB", "ramGB", "cores", "mobile", "fallback", "userAgent",
];

/** Load records as CSV, for exporting to a spreadsheet. */
export function toCsv(records: LoadRecord[]): string
{
  const cell = (value: unknown) =>
  {
    if (value == null) return "";

    const text = String(value);

    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = records.map((r) => CSV_COLUMNS.map((c) => cell(r[c])).join(","));

  return [CSV_COLUMNS.join(","), ...rows].join("\n");
}
