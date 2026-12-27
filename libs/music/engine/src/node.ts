import type { WorkletSetup } from './protocol';
import { channelCounts, PROCESSOR_NAME } from './protocol';

/** Adds the worklet to a context and makes the node, with a stereo output for every track and those of the lines. */
export async function createEngineNode(context: BaseAudioContext, workletUrl: string, setup: WorkletSetup): Promise<AudioWorkletNode> {
  await context.audioWorklet.addModule(workletUrl);
  const channels = channelCounts(setup);
  return new AudioWorkletNode(context, PROCESSOR_NAME, {
    numberOfInputs: 0,
    numberOfOutputs: channels.length,
    outputChannelCount: [...channels],
    processorOptions: setup,
  });
}
