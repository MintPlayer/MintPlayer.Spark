// Writes public/banks/gu.sf2 (copy) and public/banks/piano.sf2 (program 0 alone): node tools/split-bank.ts bank/gu.sf2
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { BasicSoundBank, SoundBankLoader } from 'spessasynth_core';

const source = SoundBankLoader.fromArrayBuffer(new Uint8Array(readFileSync(process.argv[2])).slice().buffer as ArrayBuffer);
const piano = new BasicSoundBank('sf2');
piano.soundBankInfo = { ...source.soundBankInfo };
piano.clonePreset(source.presets.find(p => p.program === 0 && p.bankMSB === 0 && !p.isGMGSDrum)!);
piano.flush();
mkdirSync('public/banks', { recursive: true });
copyFileSync(process.argv[2], 'public/banks/gu.sf2');
writeFileSync('public/banks/piano.sf2', new Uint8Array(piano.writeSF2()));
