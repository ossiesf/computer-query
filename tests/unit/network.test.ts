import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { argMax, forward, incoming, layerInputs, softmax, toMnist, type NetworkFile } from "../../src/network/mlp";

const net = JSON.parse(readFileSync("public/network/digits.json", "utf8")) as NetworkFile;

describe("forward", () =>
{
  it("gives the same probabilities as PyTorch for all 100 test digits", () =>
  {
    for (const sample of net.samples)
    {
      const result = forward(net, sample.pixels.map((p) => p / 255));

      result.probabilities.forEach((p, digit) => expect(p).toBeCloseTo(sample.expected[digit], 4));
      expect(result.prediction).toBe(argMax(sample.expected));
    }
  });

  it("recognizes most of the test digits, and reports each hidden layer's activations", () =>
  {
    const correct = net.samples.filter((s) => forward(net, s.pixels.map((p) => p / 255)).prediction === s.label).length;
    const { hidden } = forward(net, net.samples[0].pixels.map((p) => p / 255));

    expect(correct).toBeGreaterThanOrEqual(90);
    expect(hidden.map((h) => h.length)).toEqual([32, 16]);
    expect(hidden.flatMap((h) => [...h]).every((v) => v >= 0)).toBe(true); // ReLU
  });
});

describe("softmax and argMax", () =>
{
  it("turns scores into probabilities that add to 1, without overflowing on large scores", () =>
  {
    const p = softmax(Float32Array.from([1000, 1001, 999]));

    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(argMax(p)).toBe(1);
  });
});

describe("toMnist", () =>
{
  /** A drawing of `size`×`size` with a filled rectangle. */
  const drawing = (size: number, x: number, y: number, w: number, h: number): Float32Array =>
  {
    const g = new Float32Array(size * size);

    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) g[yy * size + xx] = 1;

    return g;
  };

  it("returns all zeros for an empty drawing", () =>
  {
    expect([...toMnist(new Float32Array(280 * 280), 280, 280)].every((v) => v === 0)).toBe(true);
  });

  it("scales the ink to 20 pixels tall and centers it, wherever and however big it was drawn", () =>
  {
    for (const [x, y, w, h] of [[10, 10, 30, 120], [200, 150, 60, 120], [120, 40, 6, 12]])
    {
      const img = toMnist(drawing(280, x, y, w, h), 280, 280);
      const rows = [...Array(28).keys()].filter((r) => img.slice(r * 28, r * 28 + 28).some((v) => v > 0));
      const cols = [...Array(28).keys()].filter((c) => [...Array(28).keys()].some((r) => img[r * 28 + c] > 0));

      expect(rows.length).toBe(20);
      expect(Math.abs((rows[0] + rows.at(-1)!) / 2 - 13.5)).toBeLessThanOrEqual(1);
      expect(Math.abs((cols[0] + cols.at(-1)!) / 2 - 13.5)).toBeLessThanOrEqual(1);
    }
  });

  it("a test digit, put through it again, is still recognized", () =>
  {
    const recognized = net.samples.filter((s) => forward(net, toMnist(s.pixels.map((p) => p / 255), 28, 28)).prediction === s.label).length;

    expect(recognized).toBeGreaterThanOrEqual(85);
  });
});

describe("sums and incoming contributions", () =>
{
  const input = net.samples[0].pixels.map((p) => p / 255);
  const result = forward(net, input);

  it("each neuron's sum is its bias plus every incoming contribution, and ReLU keeps only the positive part", () =>
  {
    for (const [layer, neuron] of [[0, 3], [1, 5], [2, net.samples[0].label]] as const)
    {
      const parts = incoming(net, layer, neuron, layerInputs(input, result, layer));
      const total = net.layers[layer].biases[neuron] + parts.reduce((s, c) => s + c.amount, 0);

      expect(result.sums[layer][neuron]).toBeCloseTo(total, 4);

      if (layer < 2) expect(result.hidden[layer][neuron]).toBeCloseTo(Math.max(0, total), 4);
    }
  });

  it("lists connections strongest-contribution first", () =>
  {
    const parts = incoming(net, 1, 0, result.hidden[0]);

    expect(parts).toHaveLength(32);
    expect(Math.abs(parts[0].amount)).toBeGreaterThanOrEqual(Math.abs(parts[1].amount));
    expect(parts[0]).toEqual({ from: parts[0].from, weight: net.layers[1].weights[0][parts[0].from], amount: expect.any(Number) });
  });
});
