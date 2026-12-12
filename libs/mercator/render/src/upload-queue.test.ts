import { UploadQueue } from './upload-queue';

const MB = 2 ** 20;

describe('UploadQueue (§5.19)', () => {
  it('gives each frame what fits its budget, in the order it arrived, and never nothing', () => {
    const queue = new UploadQueue<string>(4 * MB);
    queue.push('a', 3 * MB);
    queue.push('b', 2 * MB);
    queue.push('c', 1 * MB);
    expect(queue.bytes).toBe(6 * MB);
    expect(queue.take()).toEqual(['a']);
    expect(queue.take()).toEqual(['b', 'c']);
    expect(queue.take()).toEqual([]);
    expect(queue.length).toBe(0);
  });

  it('sends an item larger than the budget alone', () => {
    const queue = new UploadQueue<string>(4 * MB);
    queue.push('big', 10 * MB);
    queue.push('small', 1 * MB);
    expect(queue.take()).toEqual(['big']);
    expect(queue.take()).toEqual(['small']);
  });
});
