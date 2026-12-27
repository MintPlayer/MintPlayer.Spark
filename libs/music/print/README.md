# @mintplayer/music-print

`printSong(song, about, fonts)` gives a PDF file of a song's score: A4, vectors and embedded fonts, with the title, the names of the parts, page numbers and
the rights. The notation library engraves; `PageCanvas` is a canvas with the calls that it makes, which writes into a page of `@mintplayer/mercator-pdf`.

`assets/` has the fonts that go into the file. The app serves them, and they are read only when a PDF is made:

- `mintplayer-score.ttf`: the music. It is made out of Bravura by `tools/score-font.py`; as a modified version it may not have that name (SIL OFL 1.1, `MintPlayerScore-OFL.txt`).
- `LiberationSerif-*.ttf`: the text (SIL OFL 1.1, `Liberation-LICENSE.txt`), as they are.
