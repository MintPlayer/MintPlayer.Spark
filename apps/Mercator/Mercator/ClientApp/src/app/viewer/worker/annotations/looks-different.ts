/**
 * "This dimension will look different" (D28): said once per drawing, however many dimensions are rebuilt. A drawing is named by its
 * key; opening another one starts again. The worker asks `take(key)` for each rebuild whose `looksDifferent` is true and posts the
 * message only when it answers true.
 */
export class LooksDifferentOnce {
  private readonly said = new Set<string>();

  /** True the first time for this drawing, false afterwards. */
  take(drawingKey: string): boolean {
    if (this.said.has(drawingKey)) return false;
    this.said.add(drawingKey);
    return true;
  }

  /** A drawing was closed: its next opening says it again. */
  forget(drawingKey: string): void {
    this.said.delete(drawingKey);
  }
}
