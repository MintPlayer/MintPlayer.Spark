# MintPlayer.MP3

Writes MP3 files from samples, in managed code without dependencies: MPEG-1 Layer III, joint stereo, a constant bit rate, at 32, 44.1 or 48 kHz.

```csharp
using MintPlayer.MP3;

float[] left = ..., right = ...; // from -1 to 1
byte[] file = Mp3.Encode(left, right, sampleRate: 48000, kbits: 192, new Mp3About { Title = "My song", Composer = "Me" });
```

For one channel, use `Mp3.Encode(samples, sampleRate)`. `Mp3.SampleRates` and `Mp3.BitRates` say what the format has.

- It is made for finished sounds: the whole file comes back as one array.
- It doesn't read MP3 files, resample, or write a variable bit rate.
- The encoder is our own, written from the format's description. It has no code of LAME or Shine. `NOTICE.md` says where its tables come from.

It was made for [Mintbeats](https://mintbeats.mintplayer.com), the music studio in
[MintPlayer.Spark](https://github.com/MintPlayer/MintPlayer.Spark), which runs the same encoder as TypeScript in the browser.
