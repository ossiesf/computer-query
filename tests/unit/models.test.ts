import { prebuiltAppConfig } from "@mlc-ai/web-llm";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, MODEL_FAMILIES } from "../../src/config";
import { effectiveContext } from "../../src/context";
import { describeLoadProgress, familyByKey, modelId, recommend, resolveModel } from "../../src/models";
import type { DeviceInfo } from "../../src/types";

const desktop: DeviceInfo = {
  webgpu: true, f16: true, maxBufferMB: 4096, fallback: false, gpu: "apple", ramGB: undefined, cores: 10, mobile: false,
};

const pick = (device: DeviceInfo, cap: Parameters<typeof recommend>[1] = null) =>
{
  const r = recommend(device, cap);

  return `${r.family.key} ${r.precision}`;
};

describe("recommend", () =>
{
  it("desktop (incl. Safari, which reports no RAM) → largest model", () =>
  {
    expect(pick(desktop)).toBe("qwen15 f16");
  });

  it("4 GB RAM → mid model", () =>
  {
    expect(pick({ ...desktop, ramGB: 4 })).toBe("llama1 f16");
  });

  it("small GPU buffer → mid model", () =>
  {
    expect(pick({ ...desktop, maxBufferMB: 512 })).toBe("llama1 f16");
  });

  it("phone → smallest model, unless it reports 8 GB", () =>
  {
    expect(pick({ ...desktop, mobile: true, ramGB: 4 })).toBe("smol360 f16");
    expect(pick({ ...desktop, mobile: true, ramGB: 8 })).toBe("llama1 f16");
  });

  it("software GPU → smallest model", () =>
  {
    expect(pick({ ...desktop, fallback: true })).toBe("smol360 f16");
  });

  it("no shader-f16 → q4f32 build of the same size", () =>
  {
    expect(pick({ ...desktop, f16: false })).toBe("qwen15 f32");
  });

  it("respects the cap set after a failed load", () =>
  {
    expect(pick(desktop, "smol360")).toBe("smol360 f16");
    expect(pick({ ...desktop, mobile: true }, "qwen15")).toBe("smol360 f16"); // cap never raises
  });
});

describe("resolveModel", () =>
{
  it("uses the recommendation in Auto mode", () =>
  {
    expect(resolveModel(DEFAULT_SETTINGS, desktop).id).toBe("Qwen2.5-1.5B-Instruct-q4f16_1-MLC");
  });

  it("manual choices override Auto", () =>
  {
    const settings = { ...DEFAULT_SETTINGS, model: "llama1" as const, precision: "f32" as const };

    expect(resolveModel(settings, desktop).id).toBe("Llama-3.2-1B-Instruct-q4f32_1-MLC");
  });
});

describe("model list", () =>
{
  it("every model and precision exists in WebLLM's built-in list, with the memory size it reports", () =>
  {
    const prebuilt = new Map(prebuiltAppConfig.model_list.map((m) => [m.model_id, m]));

    for (const family of MODEL_FAMILIES)
    {
      for (const precision of ["f16", "f32"] as const)
      {
        const entry = prebuilt.get(modelId(family, precision));

        expect(entry, `${family.name} ${precision}`).toBeDefined();
        expect(Math.abs((entry?.vram_required_MB ?? 0) - family.vramMB[precision]), `${family.name} ${precision} VRAM`).toBeLessThan(2);
      }
    }
  });

  it("is ordered largest to smallest, so a failed load steps down to a smaller model", () =>
  {
    const sizes = MODEL_FAMILIES.map((f) => f.vramMB.f16);

    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it("only Qwen3 and Qwen3.5 offer Think", () =>
  {
    const thinkers = MODEL_FAMILIES.filter((f) => f.supportsThinking).map((f) => f.key);

    expect(thinkers).toEqual(["qwen35_4b", "qwen3_4b", "qwen35_2b", "qwen3_17b"]);
  });

  it("Gemma 4's browser build caps the context window at 4,096 tokens", () =>
  {
    expect(effectiveContext(16384, familyByKey("gemma4_e2b"), desktop)).toEqual({ tokens: 4096, reason: "Gemma 4 E2B supports up to 4,096 tokens in the browser" });
    expect(effectiveContext(16384, familyByKey("qwen35_4b"), desktop)).toEqual({ tokens: 16384 });
  });
});

describe("describeLoadProgress", () =>
{
  it("turns WebLLM's download message into two plain lines: progress, then what to expect", () =>
  {
    const text = "Fetching param cache[54/78]: 1641MB fetched. 72% completed, 66 secs elapsed. It can take a while when we first visit this page to populate the cache. Later refreshes will become faster.";

    expect(describeLoadProgress(text, 0.72)).toBe(
      "Downloading the model: 1.6 of about 2.2 GB (72%)\n"
      + "This happens once. Next time it loads from your browser in a few seconds.",
    );
  });

  it("leaves out the total until there's enough progress to estimate it", () =>
  {
    expect(describeLoadProgress("Fetching param cache[1/78]: 30MB fetched. 1% completed", 0.01)).toMatch(/^Downloading the model: 0\.0 GB \(1%\)\n/);
  });

  it("describes the later phases in plain words, and anything unknown generically", () =>
  {
    expect(describeLoadProgress("Loading model from cache[14/31]: 557MB loaded. 55% completed, 27 secs elapsed.", 0.55)).toBe("Loading the model from your browser: 55%");
    expect(describeLoadProgress("Loading GPU shader modules[3/40]: 7% completed", 0.9)).toBe("Getting your GPU ready: 90%");
    expect(describeLoadProgress("Something new", 0.5)).toBe("Loading the model: 50%");
  });
});
