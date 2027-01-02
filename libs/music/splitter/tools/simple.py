"""Makes the ONNX file of SCNet, which half.py then turns into assets/splitter-simple.bin:

    python simple.py <folder of the SCNet repository> <scnet_base.th> <scnet.onnx>
    python half.py <scnet.onnx> <assets/splitter-simple.bin>

Both come from https://github.com/starrytong/SCNet (MIT). In goes the spectrum of 11 seconds, and out come those of the four parts; src/networks.ts says in
which order. The Fourier transforms inside the network become multiplications with fixed tables, because not every runtime has an operator for them.
Needs torch, onnx and pyyaml.
"""
import sys
from pathlib import Path
import torch, yaml

repository = Path(sys.argv[1])
sys.path.insert(0, str(repository))
from scnet.SCNet import SCNet  # noqa: E402

TONES, FRAMES = 2049, 476
net = SCNet(**yaml.safe_load((repository / "conf" / "config.yaml").read_text())["model"])
state = torch.load(sys.argv[2], map_location="cpu", weights_only=True)
for key in ("best_state", "state"): state = state.get(key, state)
net.load_state_dict({k.removeprefix("module."): v for k, v in state.items()})
net.eval()

half = FRAMES // 2 + 1
angle = 2 * torch.pi * torch.arange(half)[:, None].double() * torch.arange(FRAMES)[None].double() / FRAMES
COS, SIN = (torch.cos(angle) * FRAMES ** -0.5).float().T, (-torch.sin(angle) * FRAMES ** -0.5).float().T
twice = torch.full((half,), 2.0)
twice[0] = twice[-1] = 1


class Fourier(torch.nn.Module):
    def __init__(self, inverse, channels):
        super().__init__()
        self.inverse, self.channels = inverse, channels
        self.register_buffer("a", COS.T * twice[:, None] if inverse else COS)
        self.register_buffer("b", SIN.T * twice[:, None] if inverse else SIN)

    def forward(self, x):
        if not self.inverse: return torch.cat([x @ self.a, x @ self.b], 1)
        c = self.channels // 2
        return x[:, :c] @ self.a + x[:, c:] @ self.b


class Core(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.net = net

    def forward(self, x):
        mean = x.mean(dim=(1, 2, 3), keepdim=True)
        std = ((x - mean) ** 2).mean(dim=(1, 2, 3), keepdim=True).sqrt()
        x = (x - mean) / (1e-5 + std)
        kept = []
        for layer in self.net.encoder:
            x, *rest = layer(x)
            kept.append(rest)
        x = self.net.separation_net(x)
        for fusion, up in self.net.decoder:
            skip, lengths, origin = kept.pop()
            x = up(fusion(x, skip), lengths, origin)
        return x * std + mean


net.separation_net.feature_conversion = torch.nn.ModuleList([Fourier(o.inverse, o.channels) for o in net.separation_net.feature_conversion])
with torch.no_grad():
    torch.onnx.export(Core().eval(), (torch.randn(1, 4, TONES, FRAMES),), sys.argv[3], input_names=["spec"], output_names=["parts"], opset_version=17, dynamo=False)
