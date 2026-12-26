/**
 * A tiny generated bank for timing tests: program 0 is a looped 1 kHz square wave that starts at full level,
 * so the first non-zero sample is the onset. Real instruments have soft attacks and can't be measured that way.
 */
import { BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes, SampleTypes } from 'spessasynth_core';

export function testBank(): ArrayBuffer {
  const bank = new BasicSoundBank('sf2');
  const points = new Int16Array(4800);
  for (let i = 0; i < points.length; i++) points[i] = i % 48 < 24 ? 8000 : -8000;
  const sample = new BasicSample('square', 48000, 69, 0, SampleTypes.monoSample, 48, 4752);
  sample.setRawData(points);
  const instrument = new BasicInstrument();
  instrument.name = 'square';
  instrument.createZone(sample);
  instrument.globalZone.setGenerator(GeneratorTypes.sampleModes, 1);
  const preset = new BasicPreset(bank);
  preset.name = 'square';
  preset.program = 0;
  preset.createZone(instrument);
  bank.addSamples(sample);
  bank.addInstruments(instrument);
  bank.addPresets(preset);
  bank.flush();
  return bank.writeSF2();
}
