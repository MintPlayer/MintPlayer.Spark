/** A mark of the Timeline's ruler: a time in seconds and its text; the major ones carry the text. */
export interface RulerTick {
  readonly time: number;
  readonly label: string | null;
}

/** The steps a ruler's marks may be a whole number of, in seconds. */
const STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120];

/** The most labels a ruler takes, however wide. */
const MAX_LABELS = 12;

/**
 * The room a label takes on the ruler, in CSS pixels. A label ("1.80") is about 28 pixels wide and reads from its mark, while the
 * end's label reads back from the end: two labels side by side need twice that, and a gap.
 */
const LABEL_ROOM_PX = 64;

/** How many labels a ruler `width` pixels wide takes: at least the start and the end, and at most twelve. Unknown (0), twelve. */
export function labelsFitting(width: number): number {
  return width > 0 ? Math.max(2, Math.min(MAX_LABELS, Math.floor(width / LABEL_ROOM_PX))) : MAX_LABELS;
}

/** Whether a step is a whole number of frames, so its marks fall on frames and say their time as it is. */
const onFrames = (step: number, fps: number): boolean => Math.abs(step * fps - Math.round(step * fps)) < 1e-6;

/**
 * The marks of a ruler for a clip of `duration` seconds: a label about every tenth of the length, on a round step. The step is a
 * whole number of frames at `fps` where one fits, so a mark is on a frame and its label is that frame's time: a quarter of a second
 * at 30 fps is 7.5 frames, and its marks read 0.27 and 0.77 (2026-12-16). Where none fits, the marks are rounded to frames.
 */
export function rulerTicks(duration: number, fps: number, maxLabels = MAX_LABELS): RulerTick[] {
  if (!(duration > 0)) return [];
  const fits = STEPS.filter((candidate) => duration / candidate <= maxLabels);
  const step = fits.find((candidate) => onFrames(candidate, fps)) ?? fits[0] ?? STEPS[STEPS.length - 1];
  const ticks: RulerTick[] = [];
  const count = Math.floor(duration / step + 1e-9);
  for (let i = 0; i <= count; i++) {
    const time = Math.round(i * step * fps) / fps;
    ticks.push({ time, label: step < 1 ? time.toFixed(2) : String(time) });
  }
  return ticks;
}
