/*
 * Docs/mercator_library_update_PRD.md D13 (#833): the editor places its tool windows for the dock's size, and a direct link
 * opens while the shell's content still slides (its margin has a transition of 0.3 s, on the first page load too), so the
 * size is not the final one. This waits until nothing around the dock changes its size any more.
 */

/** The properties a transition changes the size of the dock with. */
const SIZE_PROPERTY = /^(margin|padding|width|height|min-|max-|flex|left|right|top|bottom|inset|gap|grid|border|translate|scale)/;

export interface WhenStillOptions {
  /** The longest the wait takes in total, in ms: a slide that never ends does not keep the windows away. */
  readonly cap?: number;
  /** Calls back on the next frame. */
  readonly frame?: (callback: () => void) => unknown;
  /** Ends the wait early, when the component is destroyed. */
  readonly signal?: AbortSignal;
}

const parentOf = (element: Element): Element | null => element.parentElement ?? ((element.getRootNode?.() as ShadowRoot | undefined)?.host ?? null);

/** The finite transitions and animations on the element and its ancestors that are running and change its size. */
function runningAround(element: Element): Animation[] {
  const running: Animation[] = [];
  for (let current: Element | null = element; current !== null; current = parentOf(current)) {
    for (const animation of current.getAnimations?.() ?? []) {
      // A play that is still pending reports running as well.
      if (animation.playState !== 'running') continue;
      // An infinite animation (a spinner) never ends, so it never counts.
      if (animation.effect?.getComputedTiming().endTime === Infinity) continue;
      const property = (animation as Partial<CSSTransition>).transitionProperty;
      if (property !== undefined && !SIZE_PROPERTY.test(property)) continue;
      running.push(animation);
    }
  }
  return running;
}

/**
 * Resolves once no finite transition or animation runs on the element or an ancestor, for one more frame as well: the
 * shell's classes are set by later effects of the same tick, so a transition may start just after the first render. With
 * nothing running it takes that one frame. A cancelled animation counts as ended. After `cap` ms it resolves anyway.
 */
export function whenStill(element: Element, { cap = 1000, frame = (callback) => requestAnimationFrame(callback), signal }: WhenStillOptions = {}): Promise<void> {
  return new Promise<void>((resolve) => {
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, cap);
    signal?.addEventListener('abort', done);
    if (signal?.aborted) return done();

    const run = async () => {
      // A look, a frame, a look: both must find nothing running.
      let quiet = 0;
      while (!over && quiet < 2) {
        const running = runningAround(element);
        if (running.length === 0) {
          quiet++;
          if (quiet < 2) await new Promise<void>((next) => frame(() => next()));
        } else {
          quiet = 0;
          // A cancelled animation's `finished` rejects.
          await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
        }
      }
      done();
    };
    run().catch(done);
  });
}
