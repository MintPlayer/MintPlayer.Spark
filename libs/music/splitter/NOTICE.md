# Notices

The two networks in `assets` were made and trained by others. We only put them in another form (`tools/fine.py`, `tools/simple.py`, `tools/half.py`).

| File | Network | Maker | Licence |
|---|---|---|---|
| `splitter-fine.bin` | [MVSep Mega 53](https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/tag/v1.0.21), 4 of its 53 instruments | Roman Solovyev (ZFTurbo) | MIT ([their words](https://github.com/ZFTurbo/Music-Source-Separation-Training/issues/245)), `LICENSE-mvsep-mega53.txt` |
| `splitter-simple.bin` | [SCNet](https://github.com/starrytong/SCNet) | Weinan Tong and others | MIT, `LICENSE-scnet.txt` |

The design of MVSep Mega 53 is BS-RoFormer, by Wei-Tsung Lu, Ju-Chiang Wang, Qiuqiang Kong and Yun-Ning Hung. Its maker says that they don't hold the
copyright to all the music that it learned from, and gives no guarantee about that.

They run in [ONNX Runtime](https://github.com/microsoft/onnxruntime), Copyright Microsoft Corporation, under the MIT License, from the npm package
`onnxruntime-web`.

## The network that we train ourselves

It is not in the app. It learned from the answers of two others: it heard songs, and what these two had made of them.

| Network | Makers | Licence | What ours learned from it |
|---|---|---|---|
| [SCNet](https://github.com/starrytong/SCNet) | Weinan Tong and others | MIT | bass, drums and the rest |
| [Mel-Band RoFormer](https://huggingface.co/KimberleyJSN/melbandroformer), the voice model | Kimberley Jensen, after the design of Ju-Chiang Wang, Wei-Tsung Lu and Minz Won | MIT | the voice |

It also practised with music that our own program made up and played on the instruments of `libs/music/bank`, whose makers are named in
`libs/music/bank/tools/sources.mjs` and on the credits page of Mintbeats.

And it practised with these collections:

| Music | Makers | Licence |
|---|---|---|
| [Slakh2100](https://zenodo.org/records/4599666), songs 21 and up | Ethan Manilow, Gordon Wichern, Prem Seetharaman and Jonathan Le Roux (WASPAA 2019) | CC BY 4.0 |
| [FMA](https://github.com/mdeff/fma), 2,880 clips from the Free Music Archive | the collection: Michaël Defferrard, Kirell Benzi, Pierre Vandergheynst and Xavier Bresson (ISMIR 2017); the music: 1,761 artists | a Creative Commons licence for each clip |

It is trained with [MintPlayer.AI](https://github.com/MintPlayer/MintPlayer.AI).
