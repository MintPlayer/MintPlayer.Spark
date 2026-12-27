import { RECORDER_NAME } from '../protocol';

// Records the microphone beside the song. Every block carries the frame of the context's clock at which it came in, which is the clock of
// `AudioEngine.frameAt`: so a recording can be put where it was sung (docs/mintbeats_PRD.md §7.1 S11).

export interface RecordedBlock {
  readonly frame: number;
  readonly samples: Float32Array;
}

/** What was recorded from a frame on. What is not there is silence. */
export function joinBlocks(blocks: readonly RecordedBlock[], from: number): Float32Array {
  const last = blocks.at(-1);
  const end = last === undefined ? from : last.frame + last.samples.length;
  const out = new Float32Array(Math.max(0, end - from));
  for (const { frame, samples } of blocks) {
    const at = frame - from;
    if (at + samples.length <= 0) continue;
    out.set(at < 0 ? samples.subarray(-at) : samples, Math.max(0, at));
  }
  return out;
}

/** The microphone as it is. What a browser does to make speech clearer spoils music, and takes away the song that is heard. */
export const openMicrophone = (): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });

/** Records a stream until `stop`. The context needs the engine's worklet: that of an `AudioEngine` has it once it is unlocked. */
export class Recorder {
  private readonly blocks: RecordedBlock[] = [];
  private readonly source: MediaStreamAudioSourceNode;
  private readonly node: AudioWorkletNode;
  /** The loudest sample since it was last read, for a meter. */
  private peak = 0;

  constructor(context: AudioContext, stream: MediaStream) {
    this.source = new MediaStreamAudioSourceNode(context, { mediaStream: stream });
    this.node = new AudioWorkletNode(context, RECORDER_NAME, { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = ({ data }: MessageEvent<RecordedBlock>) => {
      this.blocks.push(data);
      for (const sample of data.samples) this.peak = Math.max(this.peak, Math.abs(sample));
    };
    this.source.connect(this.node);
  }

  takePeak(): number {
    const { peak } = this;
    this.peak = 0;
    return peak;
  }

  /** What was recorded from a frame on; the stream stays open. */
  stop(from: number): Float32Array {
    this.source.disconnect();
    this.node.port.postMessage('stop');
    this.node.port.onmessage = null;
    return joinBlocks(this.blocks, from);
  }
}
