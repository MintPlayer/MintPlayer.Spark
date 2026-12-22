/// <reference lib="webworker" />
import { drawSurvey, type SurveyDrawingRequest, type SurveyDrawingResponse } from './survey-drawing';

// One survey's drawing per worker (docs/mercator_field_data_PRD.md D14): the page starts it, and ends it when the answer is there or the
// upload is cancelled.

const answer = (response: SurveyDrawingResponse, transfer: Transferable[] = []): void => postMessage(response, transfer);

addEventListener('message', ({ data }: MessageEvent<SurveyDrawingRequest>) => {
  drawSurvey(data).then(
    (drawn) => (drawn === null ? answer({ drawn: null, error: null }) : answer({ drawn }, [drawn.data.buffer])),
    (error: unknown) => answer({ drawn: null, error: error instanceof Error ? error.message : String(error) }),
  );
});
