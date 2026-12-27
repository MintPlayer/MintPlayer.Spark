/** Peaks per second of sound: enough for a wave on the screen. */
export const PEAKS = 50;

/** The loudest sample of each fiftieth of a second, over all channels. */
export function peaksOf(channels: readonly Float32Array[], sampleRate: number): Float32Array {
  const frames = channels[0]?.length ?? 0;
  const step = sampleRate / PEAKS;
  const out = new Float32Array(Math.ceil(frames / step));
  for (const channel of channels) {
    for (let i = 0; i < frames; i++) {
      const at = Math.floor(i / step);
      const value = Math.abs(channel[i]);
      if (value > out[at]) out[at] = value;
    }
  }
  return out;
}

/** The wave between two seconds as one SVG path, `width` wide and `height` high around the middle `y`. */
export function wavePath(peaks: Float32Array, from: number, to: number, width: number, y: number, height: number, gain = 1): string {
  // A line every two pixels, and no more than there are peaks.
  const lines = Math.max(1, Math.min(Math.floor(width / 2), Math.ceil((to - from) * PEAKS)));
  const parts: string[] = [];
  for (let i = 0; i < lines; i++) {
    const first = Math.floor((from + ((to - from) * i) / lines) * PEAKS);
    const last = Math.max(first + 1, Math.floor((from + ((to - from) * (i + 1)) / lines) * PEAKS));
    if (first >= peaks.length) break;
    let peak = 0;
    for (let k = first; k < last && k < peaks.length; k++) peak = Math.max(peak, peaks[k]);
    const half = Math.max(0.5, Math.min(1, peak * gain) * (height / 2));
    parts.push(`M${((i * width) / lines).toFixed(1)} ${(y - half).toFixed(1)}v${(half * 2).toFixed(1)}`);
  }
  return parts.join('');
}
