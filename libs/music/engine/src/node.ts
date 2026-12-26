import type { WorkletSetup } from './protocol';
import { outputCount, PROCESSOR_NAME } from './protocol';

/** Adds the worklet to a context and makes the node, with a stereo output for every track. */
export async function createEngineNode(context: BaseAudioContext, workletUrl: string, setup: WorkletSetup): Promise<AudioWorkletNode> {
  await context.audioWorklet.addModule(workletUrl);
  const outputs = outputCount(setup);
  return new AudioWorkletNode(context, PROCESSOR_NAME, {
    numberOfInputs: 0,
    numberOfOutputs: outputs,
    outputChannelCount: new Array<number>(outputs).fill(2),
    processorOptions: setup,
  });
}
