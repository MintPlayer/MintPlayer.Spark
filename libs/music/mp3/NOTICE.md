# Notices

`MintPlayer.MP3/pg/tables.pg` has the tables of ISO/IEC 11172-3 (the Huffman codes, the bands and the window), which any MP3 encoder or decoder needs as they
are. `tools/tables.py` takes them out of [minimp3](https://github.com/lieff/minimp3) by lieff, which is dedicated to the public domain (CC0 1.0), and
puts them in the form that the encoder uses. Run it with the path of a downloaded `minimp3.h` and that of `tables.pg`.
