import { HEIGHT_GLSL, HEIGHT_OUTSIDE, HEIGHT_STOPS, heightColor, heightRange, heightUniforms } from './height-colors';
import { mat4Multiply, mat4Scale, mat4Translate } from './math';

describe('heights in colour', () => {
  it('runs from the first colour to the last, and halfway between two in between', () => {
    const range = { low: 10, high: 50 };
    expect(heightColor(10, range)).toEqual(HEIGHT_STOPS[0]);
    expect(heightColor(20, range)).toEqual(HEIGHT_STOPS[1]);
    expect(heightColor(50, range)).toEqual(HEIGHT_STOPS[4]);
    expect(heightColor(15, range)).toEqual([33, 151, 234]);
  });

  it('takes the end colour a little outside the range, and a colour of its own far outside it', () => {
    const range = { low: 38, high: 42 };
    expect(heightColor(37, range)).toEqual(HEIGHT_STOPS[0]);
    expect(heightColor(43, range)).toEqual(HEIGHT_STOPS[4]);
    expect(heightColor(0, range)).toEqual(HEIGHT_OUTSIDE);
    expect(heightColor(90, range)).toEqual(HEIGHT_OUTSIDE);
  });

  it('gives a drawing at one height the colour in the middle', () => {
    expect(heightColor(7, { low: 7, high: 7 })).toEqual(HEIGHT_STOPS[2]);
    const { rise, range } = heightUniforms({ low: 7, high: 7 }, mat4Translate(0, 0, 7));
    expect((rise[3] - range[0]) / range[1]).toBe(0.5);
  });

  it('takes the height from the place of a part, however far out it is and however it is stretched', () => {
    const place = mat4Multiply(mat4Scale(1000, 1000, 5000), mat4Translate(152_345, 171_234, 40));
    const { rise, range } = heightUniforms({ low: 200_000, high: 250_000 }, place);
    const share = (z: number): number => (rise[2] * z + rise[3] - range[0]) / range[1];
    expect(share(0)).toBe(0);
    expect(share(5)).toBe(0.5);
    expect([...heightUniforms(null, place).range]).toEqual([0, 0]);
    expect(HEIGHT_GLSL).toContain(`vec3[${HEIGHT_STOPS.length}]`);
  });

  it('finds the range that most heights are in', () => {
    expect(heightRange([])).toBeNull();
    expect(heightRange([12])).toEqual({ low: 12, high: 12 });
    const many = Array.from({ length: 1001 }, (_, i) => 30 + i / 100);
    expect(heightRange([...many, -500, 9999])).toEqual({ low: 30.19, high: 39.81 });
  });
});
