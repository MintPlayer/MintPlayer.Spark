import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { type SparkClientMethodMap } from '@mintplayer/ng-spark/client-operations';
import {
  SparkFileTaskDialogService,
  SparkProgress,
  type SparkUploadPart,
  type SparkUploadSession,
  SparkUploadSessionsService,
} from '@mintplayer/ng-spark/files';
import { SparkLanguageService } from '@mintplayer/ng-spark/services';

/** The client method "Report a file" on My drawings invokes (`ReportFileAction.ClientMethod` on the server). */
export const REPORT_FILE_METHOD = 'mercator.reportFile';

/** The upload session's kind (`ImportReportUploadHandler.ReportKind`). */
export const REPORT_KIND = 'mercator.report';

/** One part of the file: the session client sends a part this size per batch. */
const PART_BYTES = 8 * 1024 * 1024;

/** The longest note the server keeps (`ImportReportUploadHandler.MaxText`). */
const MAX_NOTE = 4000;

/**
 * "This file didn't open right" (docs/mercator_PRD.md §5.28): the file-task dialog asks for the user's consent, a note
 * and the file, then sends the file through a report's upload session. Resolves to the report's key; rejects with
 * `SparkFileTaskCancelled` when the user closes it.
 */
export function openReportDialog(
  dialog: SparkFileTaskDialogService,
  sessions: SparkUploadSessionsService,
  lang: SparkLanguageService,
  /** What went wrong when Mercator knows it, such as the viewer's error: it goes with the report. */
  error?: string | null,
): Promise<{ key: string }> {
  return dialog.open({
    title: lang.t('app.reportTitle'),
    message: lang.t('app.reportMessage'),
    accept: '.dwg,.dxf',
    note: { label: lang.t('app.reportNote'), maxLength: MAX_NOTE },
    consent: lang.t('app.reportConsent'),
    run: (file, { signal, progress, note }) =>
      sendReport(sessions, lang.t('app.reportSending'), file, note, error ?? null, signal, progress),
  });
}

/** "Report a file"'s browser half: the dialog, then the report's key as the action's answer. */
export function reportFileMethod(): SparkClientMethodMap {
  return {
    [REPORT_FILE_METHOD]: {
      supported: () => typeof Blob !== 'undefined',
      invoke: () => openReportDialog(inject(SparkFileTaskDialogService), inject(SparkUploadSessionsService), inject(SparkLanguageService)),
    },
  };
}

/** The file in parts of {@link PART_BYTES}, named by their number from 1; an empty file is one empty part. */
export function reportPartsOf(file: Blob, partBytes = PART_BYTES): SparkUploadPart[] {
  const parts: SparkUploadPart[] = [];
  let offset = 0;
  do {
    parts.push({ name: String(parts.length + 1), blob: file.slice(offset, Math.min(offset + partBytes, file.size)) });
    offset += partBytes;
  } while (offset < file.size);
  return parts;
}

/** Opens the report's session, sends the parts with their progress, and commits; a failure aborts the session. */
export async function sendReport(
  sessions: SparkUploadSessionsService,
  sendingLabel: string,
  file: File,
  note: string,
  error: string | null,
  signal: AbortSignal,
  report: (progress: SparkProgress) => void,
): Promise<{ key: string }> {
  const progress = new SparkProgress([{ key: 'send', label: sendingLabel, unit: 'bytes', total: file.size }]);
  report(progress);
  let session: SparkUploadSession<{ key: string }>;
  try {
    session = await sessions.open<{ key: string }>(REPORT_KIND, 'report', { fileName: file.name, note: note || null, error }, signal);
  } catch (error) {
    throw signal.aborted ? error : new Error(refusalOf(error));
  }
  try {
    const parts = reportPartsOf(file);
    progress.start('send', file.size);
    await sessions.upload(session, parts, {
      signal,
      onProgress: p => progress.report('send', p.bytesDone, p.bytesTotal),
    });
    await sessions.commit(session, { parts: parts.length, bytes: file.size }, { signal });
    progress.finish('send');
    return { key: session.data.key };
  } catch (error) {
    progress.fail('send');
    await sessions.abort(session).catch(() => undefined);
    throw signal.aborted ? error : new Error(refusalOf(error));
  }
}

/** The server's reason (an upload session's refusal is `{ error, code }`), else the error's own message. */
function refusalOf(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { error?: string } | null;
    return body?.error ?? error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
