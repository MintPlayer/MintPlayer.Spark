"""Makes assets/mintplayer-score.ttf, the music font that goes into a PDF: python score-font.py <repository>

It is Bravura (SIL OFL 1.1) without the glyphs that VexFlow never asks for, and as a plain TrueType file, because the PDF writer reads no WOFF2. The
licence calls that a modified version, which may not have the reserved name "Bravura": hence a name of its own. Needs fonttools and brotli.
"""
import os
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

root = sys.argv[1]
NAME = 'MintPlayer Score'

glyphs = open(os.path.join(root, 'node_modules/vexflow/build/esm/src/glyphs.js'), encoding='utf8').read()
wanted = {int(code, 16) for code in re.findall(r'\\u([0-9a-fA-F]{4})', glyphs)} | {ord(c) for c in glyphs if 0xE000 <= ord(c) <= 0xF8FF}
wanted |= {0xECA5}  # the quarter note of our own metronome mark
font = TTFont(os.path.join(root, 'libs/music/notation/assets/bravura.woff2'))
missing = wanted - set(font.getBestCmap())

options = subset.Options()
options.layout_features = []
options.name_IDs = ['*']
options.notdef_outline = True
options.hinting = False
tool = subset.Subsetter(options)
tool.populate(unicodes=wanted - missing)
tool.subset(font)
for record in list(font['name'].names):
    text = {1: NAME, 2: 'Regular', 3: NAME + ' (after Bravura 1.392)', 4: NAME, 6: NAME.replace(' ', ''), 16: NAME}.get(record.nameID)
    if text is not None:
        record.string = text
    elif record.nameID not in (0, 5, 13, 14):
        font['name'].names.remove(record)
font.flavor = None
out = os.path.join(root, 'libs/music/print/assets/mintplayer-score.ttf')
font.save(out)
print(len(wanted), 'wanted,', len(missing), 'not in the font,', len(font.getGlyphOrder()), 'glyphs,', os.path.getsize(out), 'bytes')
