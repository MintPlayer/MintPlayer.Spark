"""Basic Pitch's model.json + bin -> one small file of floats, in the order that src/net.ts reads. python -I weights.py <model folder> <out>"""
import array, json, math, sys
m = json.load(open(sys.argv[1] + '/model.json')); b = open(sys.argv[1] + '/group1-shard1of1.bin', 'rb').read()
W, at = {}, 0
for w in m['weightsManifest'][0]['weights']:
    n = math.prod(w['shape']) * (1 if w['dtype'] == 'bool' else 4)
    W[w['name'].replace('StatefulPartitionedCall/model_1/', '')] = (w['shape'], w['dtype'], b[at:at + n]); at += n
nodes = {n['name'].replace('StatefulPartitionedCall/model_1/', ''): [i.replace('StatefulPartitionedCall/model_1/', '') for i in n.get('input', [])] for n in m['modelTopology']['node']}
c = lambda i: W['cq_t2010v2_1/conv1d%s/ExpandDims_1' % ('_%d' % i if i else '')][2]
assert len({c(i) for i in range(0, 26, 3)}) == 1 and len({c(i) for i in range(1, 26, 3)}) == 1 and len({c(i) for i in range(2, 24, 3)}) == 1, 'octaves differ'
parts = [('real', c(0)), ('imaginary', c(1)), ('lowpass', c(2)), ('scale', W['cq_t2010v2_1/Sqrt'][2])]
for name in ('batch_normalization/FusedBatchNormV3/Scaled', 'batch_normalization/FusedBatchNormV3/Offset'): parts.append((name, W[[k for k in W if k.startswith(name)][0]][2]))
for node in ('re_lu_1/Relu', 'contours-reduced/BiasAdd', 're_lu_2/Relu', 'conv2d_3/BiasAdd', 're_lu_3/Relu', 'conv2d_5/BiasAdd'):
    for i in nodes[node][1:3]: parts.append((node + ' ' + str(W[i][0]), W[i][2]))
out = b''.join(p for _, p in parts)
open(sys.argv[2], 'wb').write(out)
for n, p in parts: print(n, len(p) // 4)
print('bytes', len(out))
