// Passes on what comes in, with the context's frame at which each block was heard.
class Recorder extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0][0];
    if (channel !== undefined) this.port.postMessage({ frame: currentFrame, samples: channel.slice() });
    return true;
  }
}
registerProcessor('s11-recorder', Recorder);
