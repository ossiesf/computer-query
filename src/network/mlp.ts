/**
 * The math behind the Network page: a small fully connected network (784 → 32 → 16 → 10) that
 * recognizes handwritten digits, and the step that turns a drawing into the 28×28 image it expects.
 *
 * The network was trained in Python (training/digits/train.py); this module only runs it forward.
 * Tests check it gives the same answers as PyTorch. Pure: no DOM.
 *
 * @module
 */

/** One layer of weights: `weights[out][in]` (PyTorch's layout) and one bias per output. */
export interface LayerWeights
{
  weights: number[][];
  biases: number[];
}

/** A test digit from MNIST, with the probabilities the Python model gave it. */
export interface Sample
{
  label: number;
  /** 784 grayscale values, 0–255, row by row. */
  pixels: number[];
  expected: number[];
}

/** The file written by training/digits/train.py (public/network/digits.json). */
export interface NetworkFile
{
  about: string;
  testAccuracy: number;
  /** Neurons per layer, input first: [784, 32, 16, 10]. */
  sizes: number[];
  layers: LayerWeights[];
  samples: Sample[];
}

/** What every layer did for one input: the hidden layers' activations, and the output probabilities. */
export interface ForwardResult
{
  /** One array per hidden layer, after ReLU (0 = the neuron stayed off). */
  hidden: Float32Array[];
  /** Every layer's weighted sums plus bias, before ReLU or softmax (layer 1 first, the output scores last). */
  sums: Float32Array[];
  /** One probability per digit, adding up to 1. */
  probabilities: Float32Array;
  /** The most likely digit. */
  prediction: number;
}

/** Runs the network on 784 inputs (0–1): each layer is a weighted sum plus bias, ReLU between layers, softmax at the end. */
export function forward(net: NetworkFile, input: ArrayLike<number>): ForwardResult
{
  const hidden: Float32Array[] = [];
  const sums: Float32Array[] = [];
  let values = Float32Array.from(input);

  net.layers.forEach((layer, index) =>
  {
    const isLast = index === net.layers.length - 1;
    const out = new Float32Array(layer.biases.length);
    const sum = new Float32Array(layer.biases.length);

    for (let o = 0; o < out.length; o++)
    {
      let total = layer.biases[o];
      const row = layer.weights[o];

      for (let i = 0; i < values.length; i++) total += row[i] * values[i];

      sum[o] = total;
      out[o] = isLast ? total : Math.max(0, total);
    }

    sums.push(sum);

    if (!isLast) hidden.push(out);

    values = out;
  });

  const probabilities = softmax(values);

  return { hidden, sums, probabilities, prediction: argMax(probabilities) };
}

/** One connection's share of a neuron's sum right now: the incoming signal times the weight. */
export interface Contribution
{
  /** Which neuron in the layer before. */
  from: number;
  weight: number;
  /** `weight` × the incoming neuron's value: positive pushes this neuron on, negative pushes it off. */
  amount: number;
}

/**
 * Every incoming connection of neuron `neuron` in layer `layer` (0 = first hidden layer), with what
 * each adds to its sum for `inputs` (the previous layer's values), strongest first.
 */
export function incoming(net: NetworkFile, layer: number, neuron: number, inputs: ArrayLike<number>): Contribution[]
{
  const row = net.layers[layer].weights[neuron];

  return row
    .map((weight, from) => ({ from, weight, amount: weight * inputs[from] }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || Math.abs(b.weight) - Math.abs(a.weight));
}

/** The values going into layer `layer`: the input pixels for layer 0, else the previous hidden layer. */
export function layerInputs(input: ArrayLike<number>, result: ForwardResult, layer: number): ArrayLike<number>
{
  return layer === 0 ? input : result.hidden[layer - 1];
}

/** Turns scores into probabilities that add up to 1 (shifted by the maximum, so large scores don't overflow). */
export function softmax(scores: Float32Array): Float32Array
{
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const total = exps.reduce((a, b) => a + b, 0);

  return exps.map((e) => e / total);
}

/** The index of the largest value. */
export function argMax(values: ArrayLike<number>): number
{
  let best = 0;

  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;

  return best;
}

/**
 * Turns a drawing (grayscale, 0–1, `width`×`height`) into a 28×28 MNIST-style image, the way MNIST's
 * digits were prepared: crop to the ink, scale to fit a 20×20 box keeping its shape, then place it so
 * its center of mass is in the middle. Without this, a small or off-center drawing looks nothing like
 * what the network learned from. An empty drawing gives all zeros.
 */
export function toMnist(gray: ArrayLike<number>, width: number, height: number): Float32Array
{
  const out = new Float32Array(28 * 28);
  const box = inkBox(gray, width, height);

  if (!box) return out;

  // Scale the ink to fit 20×20, averaging the source pixels that fall in each target pixel.
  const scale = 20 / Math.max(box.w, box.h);
  const tw = Math.max(1, Math.round(box.w * scale));
  const th = Math.max(1, Math.round(box.h * scale));
  const small = new Float32Array(tw * th);

  for (let y = 0; y < th; y++)
  {
    for (let x = 0; x < tw; x++)
    {
      const x0 = box.x + Math.floor(x / scale);
      const y0 = box.y + Math.floor(y / scale);
      const x1 = Math.min(box.x + box.w, box.x + Math.ceil((x + 1) / scale));
      const y1 = Math.min(box.y + box.h, box.y + Math.ceil((y + 1) / scale));
      let sum = 0;
      let count = 0;

      for (let sy = y0; sy < y1; sy++)
      {
        for (let sx = x0; sx < x1; sx++)
        {
          sum += gray[sy * width + sx];
          count++;
        }
      }

      small[y * tw + x] = count ? sum / count : 0;
    }
  }

  // Center of mass of the scaled ink, then place it so that point lands at (14, 14).
  let mass = 0;
  let cx = 0;
  let cy = 0;

  for (let y = 0; y < th; y++)
  {
    for (let x = 0; x < tw; x++)
    {
      const v = small[y * tw + x];

      mass += v;
      cx += x * v;
      cy += y * v;
    }
  }

  const left = Math.round(14 - (mass ? cx / mass : tw / 2) - 0.5);
  const top = Math.round(14 - (mass ? cy / mass : th / 2) - 0.5);

  for (let y = 0; y < th; y++)
  {
    for (let x = 0; x < tw; x++)
    {
      const ox = x + left;
      const oy = y + top;

      if (ox >= 0 && ox < 28 && oy >= 0 && oy < 28) out[oy * 28 + ox] = Math.min(1, small[y * tw + x]);
    }
  }

  return out;
}

/** The smallest rectangle holding all the ink (values above a faint threshold), or null if there's none. */
function inkBox(gray: ArrayLike<number>, width: number, height: number): { x: number; y: number; w: number; h: number } | null
{
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++)
  {
    for (let x = 0; x < width; x++)
    {
      if (gray[y * width + x] <= 0.05) continue;

      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }

  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}
