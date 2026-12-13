import {
  AttributeDefinition,
  blockModelSpaceName,
  isSurveyPoint,
  labelLayersOf,
  Point,
  SURVEY_POINT_BLOCK,
  surveyPointInsert,
  type CadDocument,
} from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import type { StylesHost } from '../styles/styles-host';
import { surveyHost } from './survey-host.testing';
import { surveySetup } from './survey-setup';

// What the first survey point adds to a drawing (docs/mercator_surveying_PRD.md D1, D7), on a real document.

const NAMES = { number: 'Point numbers', height: 'Point heights', code: 'Point codes' };

const documentOf = (worker: StylesHost): CadDocument => worker.view.builder.entities([]).document;

describe('surveySetup', () => {
  it('adds a layer for each kind of label, the block of a point, and the application id that marks the layers', () => {
    const worker = surveyHost();
    const { block, style, command } = surveySetup(worker, 'point', NAMES);
    expect([style.layers.number?.name, style.layers.height?.name, style.layers.code?.name]).toEqual(['Point numbers', 'Point heights', 'Point codes']);
    expect(block.name).toBe(SURVEY_POINT_BLOCK);
    expect(block.entities.map((entity) => entity.constructor)).toEqual([Point, AttributeDefinition, AttributeDefinition, AttributeDefinition]);
    expect(documentOf(worker).layers.entries().map((layer) => layer.name)).toEqual(['0', 'Point numbers', 'Point heights', 'Point codes']);
    expect(documentOf(worker).appIds.entries().map((id) => id.name)).toEqual(['ACAD', 'MERCATOR_LAYER']);
    expect(command.operations.every((operation) => operation.op === 'put')).toBe(true);
    expect(isSurveyPoint(surveyPointInsert({ number: '1', code: '', height: null }, [0, 0], block, style))).toBe(true);
  });

  it('is taken back whole by its inverses', () => {
    const worker = surveyHost();
    const { command } = surveySetup(worker, 'point', NAMES);
    worker.view.builder.apply(command.inverses);
    const document = documentOf(worker);
    expect(document.layers.entries().map((layer) => layer.name)).toEqual(['0']);
    expect(document.blockRecords.entries().map((record) => record.name)).toEqual([blockModelSpaceName]);
    expect(document.appIds.entries().map((id) => id.name)).toEqual(['ACAD']);
  });

  it('takes a layer that has the name already, and adds the others', () => {
    const worker = surveyHost('POINT HEIGHTS');
    surveySetup(worker, 'point', NAMES);
    const document = documentOf(worker);
    expect(document.layers.entries().map((layer) => layer.name)).toEqual(['0', 'POINT HEIGHTS', 'Point numbers', 'Point codes']);
    expect(labelLayersOf(document).height?.name).toBe('POINT HEIGHTS');
  });

  it('adds nothing to a drawing that has it all, whatever the names are now', () => {
    const worker = surveyHost('Puntnummers');
    const { view } = worker;
    const { command } = surveySetup(worker, 'point', { ...NAMES, number: 'Puntnummers' });
    // As the worker notes a command it applied.
    for (const operation of command.operations) {
      if (operation.op !== 'put') continue;
      const { handle, record } = operation;
      if (handle === view.layersHandle || record.$t === 'Layer') view.layerRecords.set(handle, record);
      if (record.$t === 'AppId') view.styles.appIds.set(handle, String(record['name']));
      if (handle === view.styles.blockTable) view.styles.tables.set(handle, record);
    }
    const again = surveySetup(worker, 'point', NAMES);
    expect(again.command.operations).toEqual([]);
    expect(again.style.layers.number?.name).toBe('Puntnummers');
  });
});
