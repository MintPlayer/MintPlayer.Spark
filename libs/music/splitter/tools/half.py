"""Makes the network that the browser downloads, half as large as the one of the training:

    python half.py <splitnet.onnx> <assets/splitter.bin>

The weights are stored in half precision, and turned into ordinary numbers when the network is opened; it calculates as before. Needs onnx and numpy.
"""
import sys
import numpy as np, onnx
from onnx import TensorProto, helper, numpy_helper

model = onnx.load(sys.argv[1])
graph = model.graph
small, casts = [], []
for weight in graph.initializer:
    numbers = numpy_helper.to_array(weight)
    if numbers.dtype != np.float32 or numbers.size < 64:
        small.append(weight)
        continue
    half = numbers.astype(np.float16)
    if not np.isfinite(half).all(): raise SystemExit(f"{weight.name} has numbers that are too large for half precision.")
    small.append(numpy_helper.from_array(half, weight.name + ".half"))
    casts.append(helper.make_node("Cast", [weight.name + ".half"], [weight.name], to=TensorProto.FLOAT))
# An initializer may also be named as an input, and then it would be asked for.
inputs = [i for i in graph.input if i.name not in {c.output[0] for c in casts}]
nodes = casts + list(graph.node)
del graph.initializer[:], graph.node[:], graph.input[:]
graph.initializer.extend(small), graph.node.extend(nodes), graph.input.extend(inputs)
onnx.checker.check_model(model)
onnx.save(model, sys.argv[2])
print(f"{len(casts)} of {len(small)} weights in half precision, {len(model.SerializeToString()) / 1e6:.1f} MB")
