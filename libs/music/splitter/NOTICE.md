# Notices

The network of this library (`assets/splitter.bin`) and the code are our own. The network learned from the answers of two others: it heard songs, and
what these two had made of them. Nothing of the two is in this library, neither code nor weights.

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

It is trained with [MintPlayer.AI](https://github.com/MintPlayer/MintPlayer.AI), and runs in [ONNX Runtime](https://github.com/microsoft/onnxruntime), Copyright Microsoft
Corporation, under the MIT License, from the npm package `onnxruntime-web`.
