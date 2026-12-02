/**
 * The Network page: a drawing pad, the network's layers lighting up as you draw, and its prediction.
 * The math is in mlp.ts; this module only draws. Loads the trained network from network/digits.json
 * (served with the app).
 *
 * @module
 */
import "../styles.css";
import { byId, el } from "../ui/widgets";
import { forward, toMnist, type ForwardResult, type NetworkFile } from "./mlp";

/** Stroke width on the 280×280 pad: about as thick, relative to the digit, as MNIST's pen strokes. */
const PEN = 20;

/** Starts the page once the network file has loaded. */
async function start(): Promise<void>
{
  const prediction = byId("prediction");

  try
  {
    const response = await fetch("network/digits.json");

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const net = (await response.json()) as NetworkFile;

    byId("about").textContent = `This network has ${net.sizes.join(" → ")} neurons and was trained on the 60,000 handwritten digits of MNIST, `
      + `reaching ${(net.testAccuracy * 100).toFixed(1)}% on its 10,000 test digits. It's tiny next to a language model (about 26,000 weights vs. billions), `
      + "which is why every neuron fits on screen. Your own handwriting may differ from MNIST's, so it's more often wrong on yours.";
    new NetworkView(net).reset();
  }
  catch (e)
  {
    prediction.textContent = `Couldn't load the network (${e instanceof Error ? e.message : e}). Reload to try again.`;
  }
}

/** The drawing pad, the "what it sees" preview, and the layers. */
class NetworkView
{
  private readonly pad = byId<HTMLCanvasElement>("pad");
  private readonly ctx = this.pad.getContext("2d", { willReadFrequently: true })!;
  private readonly seen = byId<HTMLCanvasElement>("seen").getContext("2d")!;
  private readonly hiddenRows: HTMLElement[][];
  private readonly outputRows: { row: HTMLElement; bar: HTMLElement; value: HTMLElement }[];
  private drawing = false;
  private last: { x: number; y: number } | null = null;
  private frame = 0;

  /** Builds the neuron circles and output bars, and wires up drawing and the buttons. */
  constructor(private readonly net: NetworkFile)
  {
    // One circle per hidden neuron.
    this.hiddenRows = net.sizes.slice(1, -1).map((size, layer) =>
    {
      const host = byId(`hidden${layer}`);
      const neurons = Array.from({ length: size }, (_, i) =>
      {
        const neuron = el("span", { className: "neuron" });

        neuron.dataset.index = String(i);

        return neuron;
      });

      host.replaceChildren(...neurons);

      return neurons;
    });

    // One bar per digit.
    this.outputRows = Array.from({ length: 10 }, (_, digit) =>
    {
      const row = el("div", { className: "output" });
      const bar = el("span", { className: "bar" });
      const value = el("span", { className: "value" });
      const track = el("span", { className: "track" });

      track.append(bar);
      row.append(el("span", { className: "digit", text: String(digit) }), track, value);

      return { row, bar, value };
    });
    byId("outputs").replaceChildren(...this.outputRows.map((o) => o.row));

    this.wireDrawing();
    byId("clearPad").addEventListener("click", () => this.reset());
    byId("sampleDigit").addEventListener("click", () => this.drawSample());

    // The buttons start disabled in the HTML, so nothing can be clicked before the network has loaded.
    for (const id of ["clearPad", "sampleDigit"]) byId<HTMLButtonElement>(id).disabled = false;
  }

  /** A blank pad and an empty network. */
  reset(): void
  {
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, this.pad.width, this.pad.height);
    this.update();
  }

  /** Pointer drawing with round strokes; the network updates once per frame while you draw. */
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

  /** Puts a random MNIST test digit on the pad, scaled up 10×. */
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
  }

  /** Reads the pad, runs the network, and redraws the preview, the neurons and the outputs. */
  private update(): void
  {
    const { data } = this.ctx.getImageData(0, 0, this.pad.width, this.pad.height);
    const gray = new Float32Array(this.pad.width * this.pad.height);

    for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] / 255;

    const input = toMnist(gray, this.pad.width, this.pad.height);
    const empty = input.every((v) => v === 0);

    this.showSeen(input);
    this.showResult(forward(this.net, input), empty);
  }

  /** The 28×28 image the network gets. */
  private showSeen(input: Float32Array): void
  {
    const image = this.seen.createImageData(28, 28);

    input.forEach((v, i) =>
    {
      const g = Math.round(v * 255);

      image.data.set([g, g, g, 255], i * 4);
    });
    this.seen.putImageData(image, 0, 0);
  }

  /** Lights each neuron by its activation (relative to the strongest in its layer) and fills the output bars. */
  private showResult(result: ForwardResult, empty: boolean): void
  {
    result.hidden.forEach((values, layer) =>
    {
      const max = Math.max(...values, 1e-6);

      this.hiddenRows[layer].forEach((neuron, i) =>
      {
        const level = empty ? 0 : values[i] / max;

        neuron.style.setProperty("--level", level.toFixed(3));
        neuron.classList.toggle("off", level === 0);
        neuron.title = `Neuron ${i + 1}: ${values[i].toFixed(2)}${values[i] === 0 ? " (off)" : ""}`;
      });
    });

    this.outputRows.forEach(({ row, bar, value }, digit) =>
    {
      const p = empty ? 0 : result.probabilities[digit];

      bar.style.width = `${(p * 100).toFixed(1)}%`;
      value.textContent = empty ? "" : `${Math.round(p * 100)}%`;
      row.classList.toggle("best", !empty && digit === result.prediction);
    });

    byId("prediction").textContent = empty
      ? "Draw a digit to start."
      : `Looks like a ${result.prediction} (${Math.round(result.probabilities[result.prediction] * 100)}% sure)`;
  }
}

void start();
