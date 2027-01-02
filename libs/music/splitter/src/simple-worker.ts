// The worker of the simple network, on one core: import this file in a worker of the app.
import * as ort from 'onnxruntime-web/wasm';
import { SIMPLE } from './networks';
import { serve } from './serve';

serve(SIMPLE, async ({ network, runtime }) => {
  // More threads need a page that is isolated from others. Several windows are done at the same time instead.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm: runtime };
  const session = await ort.InferenceSession.create(network, { executionProviders: ['wasm'] });
  return async (input, dimensions) => {
    const { parts } = await session.run({ spec: new ort.Tensor('float32', input, dimensions) });
    return parts.data as Float32Array;
  };
});
