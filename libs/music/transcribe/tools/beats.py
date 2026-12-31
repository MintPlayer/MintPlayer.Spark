"""Writes assets/beat-network.bin: the small network of Beat This! (https://github.com/CPJKU/beat_this, MIT) in ONNX, its large matrices in 8 bits.

Run by hand: python beats.py <clone of beat_this> <small0.ckpt> <assets/beat-network.bin>
Needs torch, onnx, onnxruntime and what beat_this needs. In 8 bits it finds the same beats in 30 seconds of seven songs, and is 7 MB instead of 12.
"""
import sys
import tempfile
from pathlib import Path

import torch
from onnxruntime.quantization import QuantType, quantize_dynamic

clone, checkpoint, out = sys.argv[1:4]
sys.path.insert(0, clone)
from beat_this.inference import load_model  # noqa: E402


class Both(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.model = load_model(checkpoint, "cpu")

    def forward(self, spect):
        answer = self.model(spect)
        return answer["beat"], answer["downbeat"]


with tempfile.TemporaryDirectory() as folder, torch.no_grad():
    full = Path(folder) / "full.onnx"
    # 1500 frames of 20 ms, 128 bands.
    torch.onnx.export(Both(), (torch.zeros(1, 1500, 128),), str(full), input_names=["spect"], output_names=["beat", "downbeat"], opset_version=17, dynamo=False)
    quantize_dynamic(str(full), out, weight_type=QuantType.QInt8, per_channel=True, op_types_to_quantize=["MatMul", "Gemm"])
