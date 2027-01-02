// The worker of the fine network, on the graphics chip: import this file in a worker of the app. One is enough, for there is one chip.
import * as ort from 'onnxruntime-web/webgpu';
import { FINE } from './networks';
import { serve } from './serve';

serve(FINE, async ({ network, runtime }) => {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm: runtime };
  // It warns 200 times about sums that it can't do beforehand, which changes nothing.
  ort.env.logLevel = 'error';
  // Only there: on the processor it takes 8 times as long as the song, and its answer is wrong.
  const session = await ort.InferenceSession.create(network, { executionProviders: ['webgpu'], logSeverityLevel: 3 });
  return async (input, dimensions) => {
    const { shares } = await session.run({ spectrum: new ort.Tensor('float32', input, dimensions) });
    const numbers = (await shares.getData()) as Float32Array;
    shares.dispose();
    return numbers;
  };
});
