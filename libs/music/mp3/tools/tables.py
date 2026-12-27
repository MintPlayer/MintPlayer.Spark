"""The tables of MPEG-1 Layer III as Polyglot, out of minimp3 (CC0): python tables.py <minimp3.h> <tables.pg>"""
import re
import sys
from fractions import Fraction

src = open(sys.argv[1], encoding='utf8').read()


def ints(name):
    body = re.search(r'\b' + re.escape(name) + r'\s*\[[^=]*=\s*\{(.*?)\};', src, re.S).group(1)
    return [int(x) for x in re.findall(r'-?\d+', body)]


tabs, tab32, tab33, tabindex = ints('tabs'), ints('tab32'), ints('tab33'), ints('tabindex')
linbits = ints('g_linbits')


def walk(codebook):
    """Every code of a table: {(x, y): (length, code)}."""
    found = {}
    stack = [(0, 0, 0, 5)]  # bits so far, their count, the node's offset, the width of its index
    while stack:
        prefix, count, offset, width = stack.pop()
        for i in range(1 << width):
            leaf = tabs[codebook + i + offset]
            bits, n = (prefix << width) | i, count + width
            if leaf < 0:
                stack.append((bits, n, -(leaf >> 3), leaf & 7))
            else:
                used = leaf >> 8
                n = count + used
                found[(leaf & 15, (leaf >> 4) & 15)] = (n, bits >> (width - used))
    return found


used = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 24]
sizes, offsets, codes, lengths = [], [], [], []
for t in used:
    table = walk(tabindex[t])
    size = max(max(k) for k in table) + 1
    assert len(table) == size * size, (t, len(table), size)
    assert sum(Fraction(1, 1 << n) for n, _ in table.values()) == 1, t
    assert len({(n, c) for n, c in table.values()}) == size * size
    sizes.append(size)
    offsets.append(len(codes))
    for x in range(size):
        for y in range(size):
            n, c = table[(x, y)]
            lengths.append(n)
            codes.append(c)
    print('table', t, 'size', size, 'longest', max(n for n, _ in table.values()))

quads = []
for which in (tab32, tab33):
    found = {}
    for word in range(1 << 10):
        leaf = which[word >> 6]
        if not leaf & 8:
            rest = (word << 4) & 1023
            leaf = which[(leaf >> 3) + (rest >> (10 - (leaf & 3)))]
        n = leaf & 7
        found.setdefault(leaf >> 4, (n, word >> (10 - n)))
        assert found[leaf >> 4] == (n, word >> (10 - n))
    assert len(found) == 16 and sum(Fraction(1, 1 << n) for n, _ in found.values()) == 1
    quads.append([found[v] for v in range(16)])

# The window: rows of h[j], h[32-j], h[32+j], h[64-j], ... for j = 1 to 15; j = 0 and 16 stand in the decoder's code.
win = ints('g_win')
h = [0] * 512
for j in range(1, 16):
    row = [abs(v) for v in win[(j - 1) * 16:j * 16]]
    for k in range(8):
        h[32 * k + j] = row[2 * k]
        h[32 * k + 32 - j] = row[2 * k + 1]
for k, v in enumerate((29, 213, 459, 2037, 5153, 6574, 37489, 75038)):
    h[32 * (k + 1)] = v
middle = [104, 1567, 9727, 64019, 9975, 45, 146, 5]
for k in range(8):
    near = (h[32 * k + 15] + h[32 * k + 17]) / 2
    best = min(middle, key=lambda v: abs(v - near))
    middle.remove(best)
    h[32 * k + 16] = best
# The low-pass it is made of runs smoothly through zero: that gives the signs, from the middle outward.
for n in range(255, 0, -1):
    after = h[n + 1], (h[n + 2] if n < 255 else h[255])
    h[n] = min((h[n], -h[n]), key=lambda v: abs(2 * after[0] - after[1] - v))
# Too small to tell near its beginning, where it is below zero.
for n in range(64):
    h[n] = -abs(h[n])
for n in range(257, 512):
    h[n] = h[512 - n]
print('window', h[0:4], h[16:257:16])
window = [v if (n // 64) % 2 == 0 else -v for n, v in enumerate(h)]


def rows_of(name):
    body = re.search(name + r'\[8\]\[\d+\] = \{(.*?)\n    \};', src, re.S).group(1)
    return [[int(x) for x in re.findall(r'\d+', row)] for row in re.findall(r'\{(.*?)\}', body)]


long_, short = rows_of('g_scf_long'), rows_of('g_scf_short')


def starts(widths):
    at, out = 0, [0]
    for w in widths:
        at += w
        out.append(at)
    return out


longs, shorts = [], []
for i in (5, 6, 7):  # 44.1, 48 and 32 kHz
    a, b = starts(long_[i][:22]), starts(short[i][0:39:3])
    assert a[-1] == 576 and b[-1] == 192, (a, b)
    longs += a
    shorts += b


def pg(name, note, values, kind='i32'):
    lines, line = [], '  '
    for v in values:
        item = f'{v}, '
        if len(line) + len(item) > 118:
            lines.append(line.rstrip())
            line = '  '
        line += item
    lines.append(line.rstrip().rstrip(','))
    return f'// {note}\nlet {name}: List<{kind}> = [\n' + '\n'.join(lines) + '\n]\n'


out = '''// The tables of MPEG-1 Layer III (ISO/IEC 11172-3). Written by libs/music/mp3/tools/tables.py out of minimp3 (CC0, see NOTICE.md); don't edit.
import "std.collections"

'''
out += '\n'.join([
    pg('huffmanTables', 'The table of the standard that each entry below is. 16 to 23 have the codes of 16, 24 to 31 those of 24.', used),
    pg('huffmanSizes', 'A table holds pairs of values below this.', sizes),
    pg('huffmanOffsets', 'Where its codes begin; the code of a pair is at x * size + y.', offsets),
    pg('huffmanLengths', 'In bits, without the signs.', lengths),
    pg('huffmanCodes', 'The codes.', codes),
    pg('linbits', 'How many bits more a value of 15 has, by table of the standard.', linbits),
    pg('quadLengths', 'The codes of four values of 0 or 1: table A, then table B.', [n for q in quads for n, _ in q]),
    pg('quadCodes', 'Without the signs.', [c for q in quads for _, c in q]),
    pg('longBands', 'Where the scale factor bands begin, 23 for each rate: 44.1, 48 and 32 kHz.', longs),
    pg('shortBands', 'The same for one window of a short block, 14 for each rate.', shorts),
    pg('analysisWindow', 'The window of the filterbank, times 65536 * 32.', window),
])
open(sys.argv[2], 'w', encoding='utf8', newline='\n').write(out)
