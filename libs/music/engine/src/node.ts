import type { EffectSetup, WorkletSetup } from './protocol';
import { channelCounts, EFFECT_NAME, PROCESSOR_NAME } from './protocol';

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

/** An effect with a node of its own. The context has the worklet already, from `createEngineNode`. */
export const createEffectNode = (context: BaseAudioContext, setup: EffectSetup): AudioWorkletNode =>
  new AudioWorkletNode(context, EFFECT_NAME, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: setup });
