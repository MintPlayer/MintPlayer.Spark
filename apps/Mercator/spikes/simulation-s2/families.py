# S4: how many symbols of KiCad's library can take a generic model from the symbol they derive from, their library and their pin names?
import re, sys, zipfile
from collections import Counter, defaultdict

symbols = {}
with zipfile.ZipFile(sys.argv[1]) as z:
    for info in z.infolist():
        if not info.filename.endswith('.kicad_sym'):
            continue
        library = info.filename.split('/')[-2].removesuffix('.kicad_symdir')
        text = z.read(info).decode('utf-8')
        name = re.search(r'\(symbol\s+"([^"]+)"', text)
        base = re.search(r'\(extends\s+"([^"]+)"', text)
        prefix = re.search(r'\(property\s+"Reference"\s+"([^"]*)"', text)
        pins = [n.strip().upper() for n in re.findall(r'\(pin\s.*?\(name\s+"([^"]*)"', text, re.S)]
        symbols[(library, name[1])] = (base[1] if base else None, prefix[1] if prefix else '', pins)

def root(key):
    seen = set()
    while symbols[key][0] and key not in seen:
        seen.add(key)
        up = (key[0], symbols[key][0])
        if up not in symbols:
            break
        key = up
    return key

def family(library, prefix, pins):
    s = set(pins)
    low = library.lower()
    if prefix in ('R', 'C', 'L') and len(pins) == 2: return 'R, C, L'
    if low.startswith('connector') or prefix in ('J', 'H', 'TP', 'FID', 'MK', '#PWR', '#FLG', '#SYM', '#LOGO'): return 'not simulated'
    if prefix == 'D' and s <= {'A', 'K', ''} and len(pins) in (2, 3): return 'diode'
    if prefix == 'Q' and {'B', 'C', 'E'} <= s: return 'bipolar transistor'
    if prefix == 'Q' and {'G', 'D', 'S'} <= s: return 'MOSFET'
    if low.startswith('amplifier_operational'): return 'op-amp'
    if low.startswith('comparator'): return 'comparator'
    if low.startswith('regulator_linear') or low.startswith('reference_voltage'): return 'linear regulator, reference'
    if low.startswith(('74', '4xxx')): return 'logic'
    if low.startswith(('mcu', 'rf_module', 'cpu', 'fpga', 'cpld', 'dsp')): return 'set pins (D34)'
    if low.startswith('regulator_switching'): return 'none: switching regulator'
    if prefix in ('SW', 'RV', 'K', 'T', 'F', 'Y'): return 'switch, potentiometer, relay, transformer, fuse, crystal'
    return 'none: ' + library

count, roots = Counter(), defaultdict(set)
for key in symbols:
    base = root(key)
    _, prefix, pins = symbols[base]
    own = symbols[key][1] or prefix
    f = family(key[0], own, pins)
    count[f] += 1
    roots[f].add(base)
total = sum(count.values())
print('symbols', total, 'roots', len({root(k) for k in symbols}))
none = {f: n for f, n in count.items() if f.startswith('none')}
for f, n in count.most_common():
    if not f.startswith('none'):
        print(f'{n:6} {n / total:6.1%} from {len(roots[f]):5} drawn symbols  {f}')
print(f'{sum(none.values()):6} {sum(none.values()) / total:6.1%} no family')
print(sorted(none.items(), key=lambda x: -x[1])[:14])
