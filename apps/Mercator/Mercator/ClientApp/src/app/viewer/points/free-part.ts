/** A box on the screen, as `getBoundingClientRect` gives one. */
export interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** A strip narrower than this shows nothing of use. */
const LEAST = 80;

const least = ({ left, top, right, bottom }: ScreenBox): number => Math.min(right - left, bottom - top);

/**
 * The part of the drawing that a window over it leaves free: the widest strip beside, above or below it. All of the drawing when
 * the window does not cover any of it, or leaves nowhere enough.
 */
export function freePart(drawing: ScreenBox, window: ScreenBox | null): ScreenBox {
  const meets = window !== null && window.left < drawing.right && window.right > drawing.left && window.top < drawing.bottom && window.bottom > drawing.top;
  if (!meets) return drawing;
  // By name: a DOMRect's sides are getters, which a spread leaves out.
  const { left, top, right, bottom } = drawing;
  const strips: ScreenBox[] = [
    { left, top, right: window.left, bottom },
    { left: window.right, top, right, bottom },
    { left, top, right, bottom: window.top },
    { left, top: window.bottom, right, bottom },
  ];
  const widest = strips.reduce((best, strip) => (least(strip) > least(best) ? strip : best));
  return least(widest) < LEAST ? drawing : widest;
}
