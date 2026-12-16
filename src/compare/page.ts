/**
 * The Compare page: loads the same model the chat uses, then lets A (defaults) and B (your
 * settings) answer side by side or talk to each other. The decisions (messages, sampling, turns)
 * are in dialogue.ts; this module only wires the page.
 *
 * @module
 */
import "../styles.css";
import { detectDevice } from "../device";
import { MODEL_FAMILIES } from "../config";
import { isModelCached, LocalModel, type Generation } from "../engine";
import { familyByKey, modelId, resolveModel } from "../models";
import { loadState } from "../storage";
import type { DeviceInfo, ModelFamily } from "../types";
import { renderRichText } from "../ui/richText";
import { byId, el } from "../ui/widgets";
import {
  BICKER_NAMES, cleanCompareSettings, COMPARE_DEFAULTS, nextSpeaker, paramsFor, PRESETS, questionMessages, SPEAKER_DEFAULTS,
  turnMessages, type CompareSettings, type Speaker, type SpeakerSettings, type Turn,
} from "./dialogue";

/** Where the Compare page keeps its settings (separate from the chat's). */
const STORAGE_KEY = "computer-query.compare";

/** A smaller context than the chat: one question, or a short conversation, fits easily. */
const CONTEXT_WINDOW = 4096;

/** B's sliders: setting key, label, range and step. */
const SLIDERS: readonly { key: "temperature" | "top_p" | "max_tokens"; label: string; min: number; max: number; step: number }[] = [
  { key: "temperature", label: "Temperature", min: 0, max: 2, step: 0.05 },
  { key: "top_p", label: "Top-p", min: 0.05, max: 1, step: 0.05 },
  { key: "max_tokens", label: "Max tokens", min: 32, max: 1024, step: 16 },
];

/** Saved Compare settings, or the defaults (storage can be unavailable). */
function loadSettings(): CompareSettings
{
  try
  {
    return cleanCompareSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  }
  catch
  {
    return cleanCompareSettings(null);
  }
}

/** The page: model, B's settings, the two modes. */
class ComparePage
{
  private readonly model = new LocalModel();
  private readonly settings = loadSettings();
  private family: ModelFamily | null = null;
  private device: DeviceInfo | null = null;
  private busy = false;
  private stopped = false;

  /** Wires the controls; the model loads in `start`. */
  constructor()
  {
    this.buildSettings();
    this.wireTabs();
    byId("askForm").addEventListener("submit", (e) =>
    {
      e.preventDefault();
      void this.askBoth();
    });
    byId("talkForm").addEventListener("submit", (e) =>
    {
      e.preventDefault();
      void this.converse();
    });
    byId("stopTalk").addEventListener("click", () =>
    {
      this.stopped = true;
      this.model.interrupt();
    });
  }

  /** Loads the model the chat would use (its choice or Auto's), from the browser's cache if it's there. */
  async start(): Promise<void>
  {
    const device = await detectDevice();

    if (!device.webgpu)
    {
      this.status("Compare needs WebGPU, which this browser doesn't have. Use Chrome on a Mac. The Network page works in any browser.");
      this.setBusy(true);

      return;
    }

    this.device = device;
    await this.fillModelMenu();
    byId<HTMLSelectElement>("cmpModel").addEventListener("change", (e) =>
    {
      this.settings.model = (e.target as HTMLSelectElement).value as CompareSettings["model"];
      this.save();
      void this.loadModel();
    });
    await this.loadModel();
  }

  /** The model menu: "Same as chat" (with the chat's model) or any model, with its size and ✓ if downloaded. */
  private async fillModelMenu(): Promise<void>
  {
    const chat = resolveModel(loadState().settings, this.device as Extract<DeviceInfo, { webgpu: true }>);
    const label = async (family: ModelFamily, name: string): Promise<string> =>
    {
      const downloaded = await isModelCached(modelId(family, chat.precision));

      return `${name} · ${(family.vramMB[chat.precision] / 1000).toFixed(1)} GB${downloaded ? " ✓" : ""}`;
    };
    const options = [
      new Option(await label(chat.family, `Same as chat: ${chat.family.name}`), "chat"),
      ...(await Promise.all(MODEL_FAMILIES.map(async (f) => new Option(await label(f, f.name), f.key)))),
    ];
    const select = byId<HTMLSelectElement>("cmpModel");

    select.replaceChildren(...options);
    select.value = this.settings.model;
  }

  /** Loads the chosen model (from the browser's cache if it's there); the chat's own choice is untouched. */
  private async loadModel(): Promise<void>
  {
    const chatSettings = loadState().settings;
    const target = resolveModel(
      this.settings.model === "chat" ? chatSettings : { ...chatSettings, model: familyByKey(this.settings.model).key },
      this.device as Extract<DeviceInfo, { webgpu: true }>,
    );

    this.family = target.family;
    this.updateThink();
    this.setBusy(true);
    byId<HTMLSelectElement>("cmpModel").disabled = true;

    try
    {
      await this.model.load(target.id, CONTEXT_WINDOW, (p) => this.status(`Loading ${target.family.name}… ${Math.round(p.progress * 100)}%`));
      this.status(`Ready: ${target.family.name}.`);
      this.setBusy(false);
      await this.fillModelMenu(); // a new download now shows ✓
    }
    catch (e)
    {
      this.status(`Couldn't load ${target.family.name}: ${e instanceof Error ? e.message : e}. Try a smaller model.`);
    }
    finally
    {
      byId<HTMLSelectElement>("cmpModel").disabled = false;
    }
  }

  /** Side by side: A answers, then B, each streaming into its column. */
  private async askBoth(): Promise<void>
  {
    const question = byId<HTMLInputElement>("question").value.trim();

    if (!question || this.busy) return;

    this.setBusy(true);
    this.stopped = false;

    try
    {
      for (const speaker of ["A", "B"] as const)
      {
        const column = byId(`col${speaker}`);
        const answer = column.querySelector<HTMLElement>(".answer")!;
        const facts = column.querySelector<HTMLElement>(".facts")!;
        const settings = this.speaker(speaker);

        facts.textContent = "";
        answer.replaceChildren(el("span", { className: "waiting", text: "…" }));

        const result = await this.generate(settings, questionMessages(settings, question), (text) => renderRichText(answer, text));

        renderRichText(answer, result.text);
        facts.textContent = this.facts(result, settings);
      }
    }
    catch (e)
    {
      this.status(`Something went wrong: ${e instanceof Error ? e.message : e}`);
    }
    finally
    {
      this.setBusy(false);
    }
  }

  /** Conversation: A and B take turns on the topic until the turn count or Stop. */
  private async converse(): Promise<void>
  {
    const topic = byId<HTMLInputElement>("topic").value.trim();

    if (!topic || this.busy) return;

    const transcript: Turn[] = [];
    const list = byId("transcript");

    list.replaceChildren();
    this.setBusy(true);
    this.stopped = false;
    byId("stopTalk").hidden = false;

    try
    {
      while (transcript.length < this.settings.turns && !this.stopped)
      {
        const speaker = nextSpeaker(transcript);
        const settings = this.speaker(speaker);
        const item = el("li", { className: `turn turn-${speaker.toLowerCase()}` });
        const body = el("div", { className: "answer" });

        item.append(el("p", { className: "who", text: this.label(speaker) }), body);
        list.append(item);

        const messages = turnMessages(speaker, settings, topic, transcript, this.settings.bicker);
        const result = await this.generate(settings, messages, (text) => renderRichText(body, text));

        renderRichText(body, result.text);
        transcript.push({ speaker, text: result.text });
      }

      this.status(this.stopped ? "Stopped." : `Done: ${transcript.length} turns with ${this.family?.name ?? "the model"}.`);
    }
    catch (e)
    {
      this.status(`Something went wrong: ${e instanceof Error ? e.message : e}`);
    }
    finally
    {
      byId("stopTalk").hidden = true;
      this.setBusy(false);
    }
  }

  /** One streamed answer with a speaker's sampling and Think setting. */
  private generate(settings: SpeakerSettings, messages: ReturnType<typeof questionMessages>, onText: (text: string) => void): Promise<Generation>
  {
    return this.model.generate(messages, {
      params: paramsFor(settings, this.family ?? undefined),
      withLogprobs: false,
      thinking: this.family?.supportsThinking ? settings.thinking : undefined,
      onText: ({ answer }) => onText(answer),
    });
  }

  /** A always uses the defaults; B uses the page's settings. */
  private speaker(speaker: Speaker): SpeakerSettings
  {
    return speaker === "A" ? SPEAKER_DEFAULTS : this.settings.b;
  }

  /** "Ada (A)" in bicker mode, else "A · defaults" / "B · your settings". */
  private label(speaker: Speaker): string
  {
    if (this.settings.bicker) return `${BICKER_NAMES[speaker]} (${speaker})`;

    return speaker === "A" ? "A · defaults" : "B · your settings";
  }

  /** "42 tokens · 25 tokens/s · temperature 0.3". */
  private facts(result: Generation, settings: SpeakerSettings): string
  {
    const params = paramsFor(settings, this.family ?? undefined);
    const speed = result.usage?.tokensPerSecond;

    return [
      this.family?.name ?? "",
      result.usage ? `${result.usage.completionTokens} tokens` : "",
      speed ? `${speed.toFixed(1)} tokens/s` : "",
      `temperature ${params.temperature}, top-p ${params.top_p}`,
      settings.thinking && this.family?.supportsThinking ? "Think on" : "",
      settings.systemPrompt ? "with instructions" : "",
    ].filter(Boolean).join(" · ");
  }

  /** B's controls: preset, instructions, sliders, Think, Reset; every change is saved. */
  private buildSettings(): void
  {
    const preset = byId<HTMLSelectElement>("preset");
    const prompt = byId<HTMLTextAreaElement>("bPrompt");

    preset.replaceChildren(...PRESETS.map((p, i) => new Option(p.name, String(i))));
    preset.addEventListener("change", () =>
    {
      this.settings.b.systemPrompt = PRESETS[Number(preset.value)].prompt;
      this.refresh();
    });
    prompt.addEventListener("input", () =>
    {
      this.settings.b.systemPrompt = prompt.value;
      this.save();
    });

    byId("bSliders").replaceChildren(...SLIDERS.map((s) =>
    {
      const row = el("div", { className: "row" });
      const label = el("label", { text: `${s.label} ` });
      const value = el("span", { className: "value" });
      const input = el("input");

      Object.assign(input, { type: "range", id: `b-${s.key}`, min: s.min, max: s.max, step: s.step });
      label.htmlFor = input.id;
      value.id = `b-${s.key}-value`;
      label.append(value);
      input.addEventListener("input", () =>
      {
        this.settings.b[s.key] = Number(input.value);
        value.textContent = input.value;
        this.save();
      });
      row.append(label, input);

      return row;
    }));

    byId<HTMLInputElement>("bThink").addEventListener("change", (e) =>
    {
      this.settings.b.thinking = (e.target as HTMLInputElement).checked;
      this.save();
    });
    byId<HTMLInputElement>("turns").addEventListener("change", (e) =>
    {
      this.settings.turns = cleanCompareSettings({ ...this.settings, turns: Number((e.target as HTMLInputElement).value) }).turns;
      this.refresh();
    });
    byId<HTMLInputElement>("bicker").addEventListener("change", (e) =>
    {
      this.settings.bicker = (e.target as HTMLInputElement).checked;
      this.save();
    });
    byId("resetB").addEventListener("click", () =>
    {
      this.settings.b = { ...COMPARE_DEFAULTS.b };
      this.refresh();
    });

    this.refresh();
  }

  /** Shows the settings in the controls, and saves them. */
  private refresh(): void
  {
    const b = this.settings.b;
    const presetIndex = PRESETS.findIndex((p) => p.prompt === b.systemPrompt);

    byId<HTMLTextAreaElement>("bPrompt").value = b.systemPrompt;
    byId<HTMLSelectElement>("preset").value = String(presetIndex < 0 ? 0 : presetIndex);

    for (const s of SLIDERS)
    {
      byId<HTMLInputElement>(`b-${s.key}`).value = String(b[s.key]);
      byId(`b-${s.key}-value`).textContent = String(b[s.key]);
    }

    byId<HTMLInputElement>("bThink").checked = b.thinking;
    byId<HTMLInputElement>("turns").value = String(this.settings.turns);
    byId<HTMLInputElement>("bicker").checked = this.settings.bicker;
    this.save();
  }

  /** Think works only on Qwen3 models; say so next to the checkbox. */
  private updateThink(): void
  {
    const can = this.family?.supportsThinking ?? false;

    byId<HTMLInputElement>("bThink").disabled = !can;
    byId("bThinkHelp").textContent = can ? "(Qwen3; uses Qwen's thinking sampling unless you changed temperature or top-p)" : `(not available with ${this.family?.name ?? "this model"}; pick a Qwen3 model in the chat)`;
  }

  /** Saves the Compare settings; storage may be unavailable, which is fine. */
  private save(): void
  {
    try
    {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    }
    catch
    {
      // Private windows can refuse storage; the settings still work for this visit.
    }
  }

  /** Side by side / Conversation tabs. */
  private wireTabs(): void
  {
    const tabs = [["tabSide", "sidePanel"], ["tabTalk", "talkPanel"]] as const;

    for (const [tab, panel] of tabs)
    {
      byId(tab).addEventListener("click", () =>
      {
        for (const [t, p] of tabs)
        {
          byId(t).setAttribute("aria-selected", String(t === tab));
          byId(p).hidden = p !== panel;
        }
      });
    }
  }

  /** Disables the Ask and Start buttons while a model is loading or answering. */
  private setBusy(busy: boolean): void
  {
    this.busy = busy;
    byId<HTMLButtonElement>("askBoth").disabled = busy;
    byId<HTMLButtonElement>("startTalk").disabled = busy;
  }

  /** The status line. */
  private status(text: string): void
  {
    byId("cmpStatus").textContent = text;
  }
}

void new ComparePage().start();
