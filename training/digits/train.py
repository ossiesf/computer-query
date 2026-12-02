"""
Trains the small digit-recognition network shown on the Network page, and exports it for the browser.

The network is deliberately tiny so every neuron fits on screen: 784 inputs (a 28×28 image) →
32 → 16 → 10 outputs (one per digit), ReLU between layers. It reaches about 96% on MNIST's test set.

    pip install -r training/requirements.txt
    python training/digits/train.py

Writes public/network/digits.json: the weights and biases, 100 test digits, and this script's own
predictions for them. The browser's math is tested against those predictions (tests/unit/network.test.ts),
so the page provably computes the same thing as PyTorch.
"""

import gzip
import json
import random
import struct
import urllib.request
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "training" / "digits" / ".mnist"
OUT = ROOT / "public" / "network" / "digits.json"

# Google's public mirror of the MNIST files (the original site is often unavailable).
MIRROR = "https://storage.googleapis.com/cvdf-datasets/mnist/"
FILES = {
    "train_images": "train-images-idx3-ubyte.gz",
    "train_labels": "train-labels-idx1-ubyte.gz",
    "test_images": "t10k-images-idx3-ubyte.gz",
    "test_labels": "t10k-labels-idx1-ubyte.gz",
}

LAYERS = [784, 32, 16, 10]
EPOCHS = 8
SEED = 0


def download() -> dict[str, np.ndarray]:
    """Downloads MNIST once (cached in training/digits/.mnist) and returns it as arrays."""
    CACHE.mkdir(parents=True, exist_ok=True)
    data = {}

    for key, name in FILES.items():
        path = CACHE / name

        if not path.exists():
            print(f"Downloading {name}…")
            urllib.request.urlretrieve(MIRROR + name, path)

        with gzip.open(path, "rb") as f:
            raw = f.read()

        if "images" in key:
            _, count, rows, cols = struct.unpack(">IIII", raw[:16])
            data[key] = np.frombuffer(raw, dtype=np.uint8, offset=16).reshape(count, rows * cols)
        else:
            data[key] = np.frombuffer(raw, dtype=np.uint8, offset=8)

    return data


def build() -> nn.Sequential:
    """784 → 32 → 16 → 10 with ReLU between layers (no activation on the output: those are logits)."""
    parts: list[nn.Module] = []

    for i in range(len(LAYERS) - 1):
        parts.append(nn.Linear(LAYERS[i], LAYERS[i + 1]))

        if i < len(LAYERS) - 2:
            parts.append(nn.ReLU())

    return nn.Sequential(*parts)


def main() -> None:
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)

    data = download()
    x_train = torch.tensor(data["train_images"], dtype=torch.float32) / 255
    y_train = torch.tensor(data["train_labels"], dtype=torch.long)
    x_test = torch.tensor(data["test_images"], dtype=torch.float32) / 255
    y_test = torch.tensor(data["test_labels"], dtype=torch.long)

    model = build()
    optimizer = torch.optim.Adam(model.parameters(), lr=1e-3)
    loss_fn = nn.CrossEntropyLoss()

    # Train in mini-batches of 128.
    for epoch in range(EPOCHS):
        order = torch.randperm(len(x_train))
        model.train()

        for start in range(0, len(order), 128):
            batch = order[start:start + 128]
            optimizer.zero_grad()
            loss = loss_fn(model(x_train[batch]), y_train[batch])
            loss.backward()
            optimizer.step()

        model.eval()

        with torch.no_grad():
            accuracy = (model(x_test).argmax(1) == y_test).float().mean().item()

        print(f"epoch {epoch + 1}: test accuracy {accuracy:.4f}")

    # Export: weights as [out][in] lists (PyTorch's layout), rounded to keep the file small.
    linears = [m for m in model if isinstance(m, nn.Linear)]
    layers = [
        {
            "weights": [[round(float(w), 5) for w in row] for row in layer.weight.detach().numpy()],
            "biases": [round(float(b), 5) for b in layer.bias.detach().numpy()],
        }
        for layer in linears
    ]

    # 100 test digits (10 of each), and what this model predicts for them, rounded weights included.
    picks = [i for d in range(10) for i in np.where(data["test_labels"] == d)[0][:10]]
    rounded = build()

    with torch.no_grad():
        for layer, exported in zip([m for m in rounded if isinstance(m, nn.Linear)], layers):
            layer.weight.copy_(torch.tensor(exported["weights"]))
            layer.bias.copy_(torch.tensor(exported["biases"]))

        probabilities = torch.softmax(rounded(x_test[picks]), dim=1).numpy()

    samples = [
        {
            "label": int(data["test_labels"][i]),
            "pixels": data["test_images"][i].tolist(),
            "expected": [round(float(p), 6) for p in probabilities[n]],
        }
        for n, i in enumerate(picks)
    ]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "about": "784-32-16-10 ReLU network trained on MNIST by training/digits/train.py",
        "testAccuracy": round(accuracy, 4),
        "sizes": LAYERS,
        "layers": layers,
        "samples": samples,
    }, separators=(",", ":")))
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB), test accuracy {accuracy:.2%}")


if __name__ == "__main__":
    main()
