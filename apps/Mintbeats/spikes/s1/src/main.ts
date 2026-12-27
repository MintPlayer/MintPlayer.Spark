/** A zoneless page that loads the worklet and offers the browser measurements as `window.s1`. */
import { Component, isDevMode, provideZonelessChangeDetection, signal } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideServiceWorker } from '@angular/service-worker';
import { naiveUrl } from './naive-url';
import { workerTrickUrl } from './worker-trick-url';
import { fileLoaderUrl } from './file-loader-url';
import { measurements } from './measure-browser';

export const variants = { naive: naiveUrl, worker: workerTrickUrl, file: fileLoaderUrl };

@Component({
  selector: 'app-root',
  template: `<h1>Mintbeats spike S1/S8</h1><button (click)="play()">Play a note</button> <span>{{ status() }}</span>`,
})
class App {
  readonly status = signal('ready');

  async play(): Promise<void> {
    this.status.set(await measurements.smoke('worker'));
  }
}

(window as unknown as { s1: unknown }).s1 = measurements;

bootstrapApplication(App, {
  providers: [
    provideZonelessChangeDetection(),
    provideServiceWorker('ngsw-worker.js', { enabled: !isDevMode(), registrationStrategy: 'registerImmediately' }),
  ],
});
