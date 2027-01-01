"""Basic Pitch and our own network in one ONNX file, whose answer is the average of both. Needs numpy and onnx.

    python libs/music/transcribe/tools/networks.py <basic-pitch.bin> <notenet.onnx> <folder of the assets>

basic-pitch.bin is what weights.py makes, and notenet.onnx is what the training of libs/music/note-hearing saves. It writes
filters.bin (the tone filters, which make the pictures of the sound, and the two numbers that scale Basic Pitch's picture) and
note-networks.bin (an ONNX file: the server has no content type for .onnx).

Inputs, each [1, 8 harmonics, 172 frames, 264 tones]: `levels` for Basic Pitch, `picture` for ours. Outputs, each [1, 1, 172, 88 keys]: `notes`
and `onsets`, from 0 to 1. And `kinds`, [1, 6, 172, 88]: that a note begins of bass, keys, guitar, strings, voice and synth lead, by ours alone.
"""
import pathlib, sys
import numpy as np, onnx
from onnx import TensorProto, helper, numpy_helper

source, ours, assets = sys.argv[1:4]
weights = np.fromfile(source, np.float32)
FILTERS = 2 * 256 * 36 + 256 + 309 + 2
weights[:FILTERS].tofile(pathlib.Path(assets) / 'filters.bin')

# Basic Pitch, in the order of the file. Its kernels are [times, pitches, inputs, outputs].
at, nodes, values = FILTERS, [], []
def take(*shape):
    global at
    count = int(np.prod(shape)); at += count
    return weights[at - count:at].reshape(shape)
def constant(name, value):
    values.append(numpy_helper.from_array(np.ascontiguousarray(value), name)); return name
def convolve(name, entry, times, pitches, inputs, outputs, stride, height, then):
    high = height // stride
    before, below = (times - 1) // 2, ((high - 1) * stride + pitches - height) // 2
    above = (high - 1) * stride + pitches - height - below
    kernel, bias = take(times, pitches, inputs, outputs), take(outputs)
    nodes.append(helper.make_node('Conv', [entry, constant(f'pitch.{name}.weight', kernel.transpose(3, 2, 0, 1)), constant(f'pitch.{name}.bias', bias)], [f'pitch.{name}.sum'],
                                  kernel_shape=[times, pitches], strides=[1, stride], pads=[before, below, times - 1 - before, above]))
    nodes.append(helper.make_node(then, [f'pitch.{name}.sum'], [f'pitch.{name}']))
    return f'pitch.{name}'
wide = convolve('contourA', 'levels', 3, 39, 8, 8, 1, 264, 'Relu')
contour = convolve('contourB', wide, 5, 5, 8, 1, 1, 264, 'Sigmoid')
notes = convolve('noteB', convolve('noteA', contour, 7, 7, 1, 32, 3, 264, 'Relu'), 7, 3, 32, 1, 1, 88, 'Sigmoid')
begins = convolve('onsetA', 'levels', 5, 5, 8, 32, 3, 264, 'Relu')
nodes.append(helper.make_node('Concat', [notes, begins], ['pitch.both'], axis=1))
onsets = convolve('onsetB', 'pitch.both', 3, 3, 33, 1, 1, 88, 'Sigmoid')
assert at == len(weights), 'These are not the weights of Basic Pitch.'

# Ours: of its 14 answers, 0 is that a note begins and 7 that one sounds, for all instruments together; 1 to 6 are that one begins, for each kind.
model = onnx.load(ours); graph = model.graph
assert [i.name for i in graph.input] == ['input'] and [o.name for o in graph.output] == ['output']
for node in graph.node:
    for names in (node.input, node.output):
        for i, name in enumerate(names):
            names[i] = 'picture' if name == 'input' else name
nodes.extend(graph.node); values.extend(graph.initializer)
half = constant('half', np.array(0.5, np.float32))
for name, index, other in (('notes', 7, notes), ('onsets', 0, onsets)):
    nodes.append(helper.make_node('Gather', ['output', constant(f'{name}.index', np.array([index], np.int64))], [f'ours.{name}.sum'], axis=1))
    nodes.append(helper.make_node('Sigmoid', [f'ours.{name}.sum'], [f'ours.{name}']))
    nodes.append(helper.make_node('Add', [f'ours.{name}', other], [f'{name}.added']))
    nodes.append(helper.make_node('Mul', [f'{name}.added', half], [name]))
nodes.append(helper.make_node('Gather', ['output', constant('kinds.index', np.arange(1, 7, dtype=np.int64))], ['ours.kinds.sum'], axis=1))
nodes.append(helper.make_node('Sigmoid', ['ours.kinds.sum'], ['kinds']))

picture = lambda name: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, 8, 172, 264])
answer = lambda name, count=1: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, count, 172, 88])
made = helper.make_model(helper.make_graph(nodes, 'notes', [picture('levels'), picture('picture')], [answer('notes'), answer('onsets'), answer('kinds', 6)], values), opset_imports=model.opset_import, ir_version=model.ir_version, producer_name='mintplayer-music-transcribe')
helper.set_model_props(made, {p.key: p.value for p in model.metadata_props} | {'basic-pitch': 'Copyright 2022 Spotify AB, Apache License 2.0'})
onnx.checker.check_model(made, full_check=True)
file = pathlib.Path(assets) / 'note-networks.bin'
file.write_bytes(made.SerializeToString(deterministic=True))
print(file.stat().st_size, 'bytes', len(nodes), 'nodes, step', next((p.value for p in made.metadata_props if p.key == 'step'), '?'))
