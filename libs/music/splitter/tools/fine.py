"""Makes assets/splitter-fine.bin: MVSep Mega 53 with four of its 53 instruments, for onnxruntime-web on a graphics chip.

    python fine.py <mvsep_mega_model_bs_roformer_53_stems_v1.ckpt> <assets/splitter-fine.bin>

The file is in https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/tag/v1.0.21 (MIT). Needs torch, onnx, onnx-ir and onnxruntime.

In goes the spectrum, [1, frames, 4100], and out come the shares, [1, parts, frames, 4100]; src/networks.ts says in which order. What is heard all over the
network is in 8 bits (in 4 the guitar breaks), and the end of each instrument in 4. A graphics chip wants small steps: the attention over time takes 8 bands
at once, and nothing joins more than 6 pieces.
"""
import logging, sys, tempfile
from pathlib import Path
import onnx, torch
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, MatMulNBitsQuantizer
from torch import nn

# Places in the list of the 53 (training.instruments in the yaml of the release).
PARTS = {"vocal": 49, "guitar": 20, "piano": 33, "bass": 4}
BANDS = [2] * 24 + [4] * 12 + [12] * 8 + [24] * 8 + [48] * 8 + [128, 129]  # tones in each band
FRAMES, DEPTH, AT_ONCE = 862, 12, 8


def norm(x, gamma):  # in full precision, because squares do not fit in half
    y = x.float()
    return (y / torch.sqrt((y * y).sum(-1, keepdim=True) + 1e-12)).type_as(x) * (gamma * gamma.shape[0] ** 0.5)


def join(pieces, axis):
    while len(pieces) > 1: pieces = [torch.cat(pieces[i:i + 6], axis) if len(pieces[i:i + 6]) > 1 else pieces[i] for i in range(0, len(pieces), 6)]
    return pieces[0]


def cut(x, sizes, axis=-1):
    at, out = 0, []
    for n in sizes: out.append(x.narrow(axis, at, n)); at += n
    return out


class Weights(nn.Module):
    """Numbers by the name that they have in the file. A module may not have dots in its names."""

    def __init__(self, weights):
        super().__init__()
        for name, numbers in weights.items(): self.add(name, numbers)

    def add(self, name, numbers): self.register_buffer(name.replace(".", "/"), numbers.float())

    def __getitem__(self, name): return self._buffers[name.replace(".", "/")]

    def __contains__(self, name): return name.replace(".", "/") in self._buffers


class Core(nn.Module):
    def __init__(self, weights):
        super().__init__()
        self.w = Weights(weights)
        for name, n in (("t", FRAMES), ("f", len(BANDS))):
            angle = torch.arange(n)[:, None].float() * self.w["layers.0.0.layers.0.0.rotary_embed.freqs"]
            self.w.add(name + ".cos", angle.cos().repeat_interleave(2, -1)), self.w.add(name + ".sin", angle.sin().repeat_interleave(2, -1))

    def linear(self, x, name):
        return nn.functional.linear(x, self.w[name + ".weight"], self.w[name + ".bias"] if name + ".bias" in self.w else None)

    def turn(self, x, kind):
        return x * self.w[kind + ".cos"] + torch.stack((-x[..., 1::2], x[..., 0::2]), -1).flatten(-2) * self.w[kind + ".sin"]

    def block(self, x, name, kind):
        b, n, _ = x.shape
        y = norm(x, self.w[f"{name}.0.norm.gamma"])
        q, k, v = self.linear(y, f"{name}.0.to_qkv").reshape(b, n, 3, 8, 64).permute(2, 0, 3, 1, 4).unbind(0)
        heard = torch.softmax(self.turn(q, kind) @ self.turn(k, kind).transpose(-1, -2) * 0.125, -1) @ v
        heard = heard * torch.sigmoid(self.linear(y, f"{name}.0.to_gates")).transpose(1, 2)[..., None]
        x = x + self.linear(heard.transpose(1, 2).reshape(b, n, 512), f"{name}.0.to_out.0")
        return x + self.linear(nn.functional.gelu(self.linear(norm(x, self.w[f"{name}.1.net.0.gamma"]), f"{name}.1.net.1")), f"{name}.1.net.4")

    def forward(self, spectrum):
        x = spectrum.to(self.w["final_norm.gamma"].dtype)
        x = join([self.linear(norm(p, self.w[f"band_split.to_features.{i}.0.gamma"]), f"band_split.to_features.{i}.1") for i, p in enumerate(cut(x, [4 * b for b in BANDS]))], 0)
        few = [min(AT_ONCE, len(BANDS) - i) for i in range(0, len(BANDS), AT_ONCE)]
        for d in range(DEPTH):
            x = join([self.block(p, f"layers.{d}.0.layers.0", "t") for p in cut(x, few, 0)], 0)
            x = self.block(x.transpose(0, 1), f"layers.{d}.1.layers.0", "f").transpose(0, 1)
        x = norm(x, self.w["final_norm.gamma"])
        parts = []
        for p in PARTS.values():
            bands = []
            for i in range(len(BANDS)):
                a, b = cut(self.linear(torch.tanh(self.linear(x[i:i + 1], f"mask_estimators.{p}.to_freqs.{i}.0.0")), f"mask_estimators.{p}.to_freqs.{i}.0.2"), [4 * BANDS[i]] * 2)
                bands.append(a * torch.sigmoid(b))
            parts.append(join(bands, -1))
        return join(parts, 0)[None].float()


def used_only(model):
    """Without the weights that nothing reads, which the quantizer leaves behind, and without the nodes that only give one another name."""
    graph = model.graph
    names = {t.name for t in graph.initializer}
    same = {n.output[0]: n.input[0] for n in graph.node if n.op_type == "Identity" and n.input[0] in names}
    for n in graph.node:
        for i, x in enumerate(n.input): n.input[i] = same.get(x, x)
    nodes = [n for n in graph.node if n.output[0] not in same]
    read = {x for n in nodes for x in n.input}
    weights = [t for t in graph.initializer if t.name in read]
    del graph.node[:], graph.initializer[:]
    graph.node.extend(nodes), graph.initializer.extend(weights)
    return model


def smaller(model, bits, names):
    others = [n.name for n in model.graph.node if n.op_type == "MatMul" and n.name not in names]
    q = MatMulNBitsQuantizer(model, algo_config=DefaultWeightOnlyQuantConfig(block_size=32, is_symmetric=True, accuracy_level=4, bits=bits), nodes_to_exclude=others)
    q.process()
    return q.model.model


if __name__ == "__main__":
    logging.disable(logging.INFO)
    state = torch.load(sys.argv[1], map_location="cpu", weights_only=True, mmap=True)
    state = state.get("state", state.get("state_dict", state))
    core = Core({k: v for k, v in state.items() if not k.startswith("mask_estimators.") or int(k.split(".")[1]) in PARTS.values()}).eval()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    core = core.half().to(device)
    with tempfile.TemporaryDirectory() as folder, torch.no_grad():
        file = Path(folder) / "fine.onnx"
        torch.onnx.export(core, (torch.zeros(1, FRAMES, 4100, device=device),), str(file), input_names=["spectrum"], output_names=["shares"], opset_version=18, dynamo=False)
        model = used_only(onnx.load(file))
    sizes = {t.name: t.dims for t in model.graph.initializer}
    weighs = [n for n in model.graph.node if n.op_type == "MatMul" and n.input[1] in sizes]
    # The weights of the parts come last: two for each band of each part.
    last = {n.name for n in weighs[-2 * len(BANDS) * len(PARTS):]}
    model = smaller(model, 8, {n.name for n in weighs} - last)
    model = used_only(smaller(model, 4, last))
    onnx.save(model, sys.argv[2])
    print(f"{Path(sys.argv[2]).stat().st_size / 1e6:.1f} MB")
