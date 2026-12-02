/**
 * The Network page: a drawing pad, the network drawn left to right (input → layer 1 → layer 2 →
 * output) with a line for every connection, the signal flowing along them as you draw, and the
 * weights of any neuron you click. The math is in mlp.ts; this module only draws. Loads the trained
 * network from network/digits.json (served with the app).
 *
 * @module
 */
import "../styles.css";
import { byId, el } from "../ui/widgets";
import { forward, incoming, layerInputs, toMnist, type ForwardResult, type NetworkFile } from "./mlp";

/** Stroke width on the 280×280 pad: about as thick, relative to the digit, as MNIST's pen strokes. */
const PEN = 20;

/** Colors for positive and negative weights (the theme's teal, and a coral). */
const POSITIVE = [95, 211, 198] as const;
const NEGATIVE = [240, 128, 110] as const;

/** How long the pulse takes to travel through the layers after you lift the pen, in ms. */
const PULSE_MS = 700;

/** A clicked neuron: its layer (0, 1 = hidden layers, 2 = output) and index. */
interface Selection
{
  layer: number;
  neuron: number;
}

/** Starts the page once the network file has loaded. */
async function start(): Promise<void>
{
  try
  {
    const response = await fetch("network/digits.json");

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const net = (await response.json()) as NetworkFile;
    const weights = net.layers.reduce((n, l) => n + l.weights.length * l.weights[0].length + l.biases.length, 0);

    byId("about").textContent = `This network has ${net.sizes.join(" → ")} neurons and ${weights.toLocaleString()} weights and biases. It was trained in PyTorch on the `
      + `60,000 handwritten digits of MNIST and gets ${(net.testAccuracy * 100).toFixed(1)}% of its 10,000 test digits right. A language model works the same way `
      + "(numbers flowing through layers of weighted sums) but with billions of weights, which is why you can't see every one. Your handwriting may differ from MNIST's, so it's more often wrong on yours.";
    new NetworkView(net).reset();
  }
  catch (e)
  {
    byId("prediction").textContent = `Couldn't load the network (${e instanceof Error ? e.message : e}). Reload to try again.`;
  }
}

/** The pad, the diagram with its wires, and the neuron inspector. */
class NetworkView
{
  private readonly pad = byId<HTMLCanvasElement>("pad");
  private readonly ctx = this.pad.getContext("2d", { willReadFrequently: true })!;
  private readonly seen = byId<HTMLCanvasElement>("seen");
  private readonly wires = byId<HTMLCanvasElement>("wires");
  /** Neuron elements per layer: layer 1, layer 2, then the 10 outputs. */
  private readonly neurons: HTMLElement[][];
  private readonly outputRows: { row: HTMLElement; bar: HTMLElement; value: HTMLElement }[];
  private input: Float32Array<ArrayBufferLike> = new Float32Array(784);
  private result: ForwardResult;
  private empty = true;
  private selected: Selection | null = null;
  private drawing = false;
  private last: { x: number; y: number } | null = null;
  private frame = 0;
  /** 0 → 3 while the pulse travels through the layers; 3 = everything visible. */
  private reveal = 3;

  /** Builds the neurons and output rows, and wires up drawing, buttons, clicks and resizing. */
  constructor(private readonly net: NetworkFile)
  {
    this.result = forward(net, this.input);

    // Hidden neurons: one button each, so they can be clicked (and reached by keyboard).
    const hidden = net.sizes.slice(1, -1).map((size, layer) =>
    {
      const buttons = Array.from({ length: size }, (_, i) => this.neuronButton(layer, i, `Layer ${layer + 1}, neuron ${i + 1}`));

      byId(`hidden${layer}`).replaceChildren(...buttons);

      return buttons;
    });

    // Outputs: a neuron, the digit, a probability bar.
    this.outputRows = Array.from({ length: 10 }, (_, digit) =>
    {
      const row = el("div", { className: "output" });
      const bar = el("span", { className: "bar" });
      const value = el("span", { className: "value" });
      const track = el("span", { className: "track" });

      track.append(bar);
      row.append(this.neuronButton(2, digit, `Output for ${digit}`), el("span", { className: "digit", text: String(digit) }), track, value);

      return { row, bar, value };
    });
    byId("outputs").replaceChildren(...this.outputRows.map((o) => o.row));
    this.neurons = [...hidden, this.outputRows.map((o) => o.row.querySelector<HTMLElement>(".neuron")!)];

    this.wireDrawing();
    byId("clearPad").addEventListener("click", () => this.reset());
    byId("sampleDigit").addEventListener("click", () => this.drawSample());
    new ResizeObserver(() => this.drawWires()).observe(byId("diagram"));

    // The buttons start disabled in the HTML, so nothing can be clicked before the network has loaded.
    for (const id of ["clearPad", "sampleDigit"]) byId<HTMLButtonElement>(id).disabled = false;
  }

  /** A blank pad and a quiet network. */
  reset(): void
  {
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, this.pad.width, this.pad.height);
    this.update();
  }

  /** A clickable neuron that opens the inspector. */
  private neuronButton(layer: number, neuron: number, label: string): HTMLButtonElement
  {
    const button = el("button", { className: "neuron" });

    button.type = "button";
    button.setAttribute("aria-label", label);
    button.dataset.layer = String(layer);
    button.dataset.index = String(neuron);
    button.addEventListener("click", () =>
    {
      this.selected = this.selected?.layer === layer && this.selected.neuron === neuron ? null : { layer, neuron };
      this.showSelection();
      this.drawWires();
    });

    return button;
  }

  /** Pointer drawing with round strokes; the network updates once per frame while you draw, and pulses when you stop. */
  private wireDrawing(): void
  {
    const point = (event: PointerEvent): { x: number; y: number } =>
    {
      const rect = this.pad.getBoundingClientRect();

      return { x: (event.clientX - rect.left) * (this.pad.width / rect.width), y: (event.clientY - rect.top) * (this.pad.height / rect.height) };
    };

    this.pad.addEventListener("pointerdown", (event) =>
    {
      this.drawing = true;
      this.last = point(event);
      this.pad.setPointerCapture(event.pointerId);
      this.stroke(this.last);
    });
    this.pad.addEventListener("pointermove", (event) =>
    {
      if (this.drawing) this.stroke(point(event));
    });

    const stop = (): void =>
    {
      if (this.drawing) this.pulse();

      this.drawing = false;
      this.last = null;
    };

    this.pad.addEventListener("pointerup", stop);
    this.pad.addEventListener("pointercancel", stop);
  }

  /** Draws a line from the last point to `to`, then schedules an update. */
  private stroke(to: { x: number; y: number }): void
  {
    const from = this.last ?? to;

    this.ctx.strokeStyle = "#fff";
    this.ctx.lineWidth = PEN;
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
    this.ctx.beginPath();
    this.ctx.moveTo(from.x, from.y);
    this.ctx.lineTo(to.x + 0.01, to.y);
    this.ctx.stroke();
    this.last = to;

    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.update());
  }

  /** Puts a random MNIST test digit on the pad, scaled up 10×, and pulses. */
  private drawSample(): void
  {
    const sample = this.net.samples[Math.floor(Math.random() * this.net.samples.length)];

    for (let i = 0; i < 784; i++)
    {
      const v = sample.pixels[i];

      this.ctx.fillStyle = `rgb(${v},${v},${v})`;
      this.ctx.fillRect((i % 28) * 10, Math.floor(i / 28) * 10, 10, 10);
    }

    this.update();
    this.pulse();
  }

  /** The signal travels left to right: each layer's wires, then its neurons, light up in turn. */
  private pulse(): void
  {
    if (this.empty || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const started = performance.now();
    const step = (now: number): void =>
    {
      this.reveal = Math.min(3, ((now - started) / PULSE_MS) * 3);
      this.paint();

      if (this.reveal < 3) requestAnimationFrame(step);
    };

    requestAnimationFrame(step);
  }

  /** Reads the pad, runs the network, and redraws everything. */
  private update(): void
  {
    const { data } = this.ctx.getImageData(0, 0, this.pad.width, this.pad.height);
    const gray = new Float32Array(this.pad.width * this.pad.height);

    for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] / 255;

    this.input = toMnist(gray, this.pad.width, this.pad.height);
    this.empty = this.input.every((v) => v === 0);
    this.result = forward(this.net, this.input);
    this.reveal = 3;
    this.showSeen();
    this.paint();
    this.showSelection();
  }

  /** Neurons, outputs and wires for the current result and pulse position. */
  private paint(): void
  {
    // Hidden neurons: brightness relative to the strongest in their layer; dashed when off.
    this.result.hidden.forEach((values, layer) =>
    {
      const max = Math.max(...values, 1e-6);
      const visible = this.reveal >= layer + 1;

      this.neurons[layer].forEach((neuron, i) =>
      {
        const level = this.empty || !visible ? 0 : values[i] / max;

        neuron.style.setProperty("--level", level.toFixed(3));
        neuron.classList.toggle("off", !this.empty && values[i] === 0);
        neuron.title = `Layer ${layer + 1}, neuron ${i + 1}: ${values[i].toFixed(2)}${values[i] === 0 ? " (off)" : ""}. Click to see its weights.`;
      });
    });

    // Outputs: probability bars and neuron brightness.
    const showOutputs = this.reveal >= 3;

    this.outputRows.forEach(({ row, bar, value }, digit) =>
    {
      const p = this.empty || !showOutputs ? 0 : this.result.probabilities[digit];

      bar.style.width = `${(p * 100).toFixed(1)}%`;
      value.textContent = this.empty ? "" : `${Math.round(p * 100)}%`;
      row.classList.toggle("best", !this.empty && showOutputs && digit === this.result.prediction);
      this.neurons[2][digit].style.setProperty("--level", p.toFixed(3));
    });

    byId("prediction").textContent = this.empty
      ? "Draw a digit to start."
      : `Looks like a ${this.result.prediction} (${Math.round(this.result.probabilities[this.result.prediction] * 100)}% sure)`;
    this.drawWires();
  }

  /** The 28×28 image the network gets. */
  private showSeen(): void
  {
    const ctx = this.seen.getContext("2d")!;
    const image = ctx.createImageData(28, 28);

    this.input.forEach((v, i) =>
    {
      const g = Math.round(v * 255);

      image.data.set([g, g, g, 255], i * 4);
    });
    ctx.putImageData(image, 0, 0);
  }

  /**
   * Draws a line for every connection between layers, colored by its weight's sign. Faint when idle;
   * brightened by the signal it carries right now (weight × incoming value). The input image feeds
   * each layer-1 neuron through one line, brightened by that neuron's sum. A selected neuron's
   * incoming lines are drawn on top, clearly.
   */
  private drawWires(): void
  {
    const diagram = byId("diagram");
    const box = diagram.getBoundingClientRect();
    const scale = devicePixelRatio || 1;

    this.wires.width = Math.round(box.width * scale);
    this.wires.height = Math.round(box.height * scale);

    const ctx = this.wires.getContext("2d")!;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);
    ctx.lineWidth = 1;

    const anchor = (element: Element, side: "left" | "right"): [number, number] =>
    {
      const r = element.getBoundingClientRect();

      return [(side === "left" ? r.left : r.right) - box.left, r.top + r.height / 2 - box.top];
    };
    const line = (from: [number, number], to: [number, number], weight: number, alpha: number, width = 1): void =>
    {
      const [r, g, b] = weight >= 0 ? POSITIVE : NEGATIVE;

      ctx.strokeStyle = `rgba(${r},${g},${b},${Math.min(1, alpha).toFixed(3)})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.lineTo(...to);
      ctx.stroke();
    };

    // Input image → layer 1: one line per neuron, brightened by its sum.
    const image = anchor(this.seen, "right");
    const sums0 = this.result.sums[0];
    const maxSum = Math.max(...sums0.map(Math.abs), 1e-6);

    this.neurons[0].forEach((neuron, i) =>
    {
      const strength = this.empty || this.reveal < 0.5 ? 0 : Math.abs(sums0[i]) / maxSum;

      line(image, anchor(neuron, "left"), sums0[i], 0.06 + strength * 0.7);
    });

    // Layer 1 → 2 and 2 → output: every connection.
    for (const layer of [1, 2])
    {
      const inputs = layerInputs(this.input, this.result, layer);
      const weights = this.net.layers[layer].weights;
      const maxWeight = Math.max(...weights.flat().map(Math.abs));
      const amounts = weights.flatMap((row) => row.map((w, from) => w * inputs[from]));
      const maxAmount = Math.max(...amounts.map(Math.abs), 1e-6);
      const live = !this.empty && this.reveal >= layer + 0.5;

      weights.forEach((row, to) =>
      {
        row.forEach((w, from) =>
        {
          const signal = live ? Math.abs(w * inputs[from]) / maxAmount : 0;

          line(anchor(this.neurons[layer - 1][from], "right"), anchor(this.neurons[layer][to], "left"), w, 0.03 + (Math.abs(w) / maxWeight) * 0.07 + signal * 0.8);
        });
      });
    }

    // The selected neuron's incoming connections, on top.
    if (this.selected && this.selected.layer > 0)
    {
      const { layer, neuron } = this.selected;
      const parts = incoming(this.net, layer, neuron, layerInputs(this.input, this.result, layer));
      const maxWeight = Math.max(...parts.map((p) => Math.abs(p.weight)));

      for (const p of parts)
      {
        line(anchor(this.neurons[layer - 1][p.from], "right"), anchor(this.neurons[layer][neuron], "left"), p.weight, 0.25 + (Math.abs(p.weight) / maxWeight) * 0.75, 2);
      }
    }
  }

  /** The inspector: the selected neuron's weights, bias and what it's doing right now. */
  private showSelection(): void
  {
    for (const layer of this.neurons) for (const n of layer) n.classList.remove("selected");

    const panel = byId("inspect");

    if (!this.selected)
    {
      panel.hidden = true;

      return;
    }

    const { layer, neuron } = this.selected;
    const isOutput = layer === this.net.layers.length - 1;
    const sum = this.result.sums[layer][neuron];
    const bias = this.net.layers[layer].biases[neuron];
    const parts = incoming(this.net, layer, neuron, layerInputs(this.input, this.result, layer));
    const map = byId<HTMLCanvasElement>("weightMap");
    const list = byId("topInputs");

    this.neurons[layer][neuron].classList.add("selected");
    panel.hidden = false;
    byId("inspectTitle").textContent = isOutput ? `Output neuron for ${neuron}` : `Layer ${layer + 1}, neuron ${neuron + 1}`;

    const now = this.empty
      ? "Draw something to see what it does."
      : isOutput
        ? `Right now its score is ${sum.toFixed(2)}, which softmax turns into ${Math.round(this.result.probabilities[neuron] * 100)}%.`
        : `Right now its sum is ${sum.toFixed(2)}, so it's ${sum > 0 ? `on (${sum.toFixed(2)})` : "off (ReLU turns negatives into 0)"}.`;

    if (layer === 0)
    {
      // 784 weights, one per pixel: shown as the picture this neuron is looking for.
      this.paintWeightMap(map, this.net.layers[0].weights[neuron]);
      map.hidden = false;
      list.replaceChildren();
      byId("inspectText").textContent = "Its 784 weights, one per pixel, drawn where the pixels are: ink on a teal pixel pushes it on, ink on a coral pixel pushes it off. "
        + `Bias ${bias.toFixed(2)}. ${now}`;

      return;
    }

    map.hidden = true;
    byId("inspectText").textContent = `${parts.length} incoming weights (highlighted in the diagram) and a bias of ${bias.toFixed(2)}. ${now} `
      + (this.empty ? "" : "Biggest contributions right now:");
    list.replaceChildren(...(this.empty ? [] : parts.slice(0, 5)).map((p) =>
    {
      const source = `layer ${layer} neuron ${p.from + 1}`;

      return el("li", {
        className: p.amount >= 0 ? "pos" : "neg",
        text: `${source}: weight ${p.weight.toFixed(2)} × value ${(p.weight ? p.amount / p.weight : 0).toFixed(2)} = ${p.amount >= 0 ? "+" : ""}${p.amount.toFixed(2)}`,
      });
    }));
  }

  /** A neuron's 784 input weights as a 28×28 image: teal positive, coral negative, black near zero. */
  private paintWeightMap(canvas: HTMLCanvasElement, weights: number[]): void
  {
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(28, 28);
    const max = Math.max(...weights.map(Math.abs), 1e-6);

    weights.forEach((w, i) =>
    {
      const t = Math.abs(w) / max;
      const [r, g, b] = w >= 0 ? POSITIVE : NEGATIVE;

      image.data.set([Math.round(r * t), Math.round(g * t), Math.round(b * t), 255], i * 4);
    });
    ctx.putImageData(image, 0, 0);
  }
}

void start();
