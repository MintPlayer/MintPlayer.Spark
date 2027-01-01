"""What PyTorch makes of a sound, for the tests of Spectrum in C# and TypeScript.
python generate_spectrum_golden.py > ../fixtures/spectrum_golden.json
"""
import json
import torch

SAMPLES, FIRST, STEP = 300_000, 40, 7919
t = torch.arange(SAMPLES, dtype=torch.float64)
left = 0.4 * torch.sin(t * 0.0627) + 0.2 * torch.sin(t * 0.2071 + 1) * torch.exp(-t / 90000) + 0.01 * torch.sin(t * t * 0.000003)
right = 0.3 * torch.sin(t * 0.0313 + 2) + 0.05 * torch.sin(t * 1.37) + 0.02
sound = torch.stack([left, right]).float().double()
# Frame 2 is the one around sample 0; what is outside the sound is silent.
padded = torch.nn.functional.pad(sound, (4096, 400_000))
spectrum = torch.stft(padded, 4096, 1024, window=torch.hann_window(4096, dtype=torch.float64), center=False, return_complex=True)
# Frame f of the recording begins at sample (f - 2) * 1024 - 2048, which is 4096 further in the padded sound.
frames = spectrum[:, :2048, FIRST:FIRST + 256].transpose(1, 2) / 4
mix = torch.cat([frames.real, frames.imag])
loudness = 0.5 * torch.log10(mix[:2] ** 2 + mix[2:] ** 2 + 1e-6) + 1
print(json.dumps({"samples": SAMPLES, "firstFrame": FIRST, "step": STEP, "mix": [round(v, 6) for v in mix.flatten()[::STEP].tolist()], "loudness": [round(v, 5) for v in loudness.flatten()[::STEP].tolist()]}))
