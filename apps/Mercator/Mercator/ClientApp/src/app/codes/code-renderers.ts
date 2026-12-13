import type { SparkAttributeRendererRegistration } from '@mintplayer/ng-spark/renderers';
import { ColorEditComponent } from './color-edit.component';
import { ColorTextComponent } from './color-text.component';
import { StyleItemEditComponent } from './style-item-edit.component';
import { StyleItemTextComponent } from './style-item-text.component';

/** The renderers a code library's model names (docs/mercator_surveying_PRD.md D13): `CodeFeature.json`. */
export const codeRenderers: SparkAttributeRendererRegistration[] = [
  {
    name: 'mercator-color',
    detailComponent: ColorTextComponent,
    columnComponent: ColorTextComponent,
    editComponent: ColorEditComponent,
  },
  {
    name: 'mercator-style-item',
    detailComponent: StyleItemTextComponent,
    columnComponent: StyleItemTextComponent,
    editComponent: StyleItemEditComponent,
  },
];
