import { signal } from '@angular/core';
import type { AssemblyReader } from '../viewer/assembly/assembly-model';
import { CameraStudio, type StudioSource } from '../viewer/cameras/camera-studio';
import { SceneCameras } from '../viewer/cameras/scene-cameras';
import { ImageExportController } from '../viewer/images/image-export.controller';
import type { ImageExportRequest, ImageExportResponse } from '../viewer/images/image-export-types';
import type { ImageSetupStore } from '../viewer/images/image-setup.store';

// A project's cameras and the images made of them (docs/mercator_3d_views_PRD.md D9). A project has no drawing, and so no worker of a drawing:
// it has a small one of its own, which writes the files, and is started for the first export.

export interface ProjectImagesOptions {
  readonly store: ImageSetupStore;
  readonly reader: AssemblyReader;
  readonly source: StudioSource;
  readonly key: () => string;
  readonly newName: (n: number) => string;
}

export class ProjectImages {
  /** The dialog with the exports. */
  readonly open = signal(false);
  readonly cameras: SceneCameras;
  readonly controller: ImageExportController;
  private readonly studio: CameraStudio;
  private worker: Worker | null = null;

  constructor({ store, reader, source, key, newName }: ProjectImagesOptions) {
    this.studio = new CameraStudio(reader, source);
    this.cameras = new SceneCameras({ store, editable: () => true, openExports: () => this.open.set(true) });
    this.controller = new ImageExportController({
      post: (request, transfer) => this.post(request, transfer),
      pictures: (asks, signal) => this.studio.pictures(asks, store.cameras(), signal),
      store,
      drawingKey: key,
      newName,
    });
  }

  /** The dialog was closed: what the pictures were made from is let go. */
  closed(): void {
    this.studio.close();
  }

  stop(): void {
    this.cameras.commit();
    this.controller.close();
    this.studio.close();
    this.worker?.terminate();
    this.worker = null;
  }

  private post(request: ImageExportRequest, transfer: Transferable[] = []): void {
    this.worker ??= this.start();
    this.worker.postMessage(request, transfer);
  }

  private start(): Worker {
    const worker = new Worker(new URL('../viewer/images/project-images.worker', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<ImageExportResponse>) => this.controller.handle(data);
    worker.onerror = ({ message }) => {
      // The next export starts another one.
      worker.terminate();
      if (this.worker === worker) this.worker = null;
      this.controller.broken(message ?? '');
    };
    return worker;
  }
}
