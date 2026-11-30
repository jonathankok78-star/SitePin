// The on-screen preview of the Word report.
//
// A phone cannot display a Word file itself, so the preview is a likeness:
// the same content (plans, label boxes, photograph tables) laid out on white
// "sheets" by the same rules that wordXml.ts uses for the real file. What it
// cannot know is exactly where Word will break the photograph tables across
// pages, so each plan's photographs are shown as one long sheet.
//
// Sizes here are in screen pixels at Word's own scale (96 pixels to the inch);
// reportPreview.ts then shrinks or enlarges the sheets to fit the screen.

import { el } from '../util/dom';
import {
  MARGIN,
  PAGE,
  PHOTO_MAX_CM,
  PLAN_HEADING_SPACE,
  TABLE_COLUMNS,
  createColourPicker,
  isSideways,
  labelBoxSizeCm,
  type WordPhoto,
  type WordPhotoGroup,
  type WordPicture,
  type WordPlan,
} from './wordXml';

/** One sheet of the preview, and how wide it is at full size, in pixels. */
export interface PreviewSheet {
  element: HTMLElement;
  width: number;
}

// Word measures pages in "twips" (1440 to the inch); the screen has 96 pixels to the inch.
const PIXELS_PER_TWIP = 96 / 1440;
const PIXELS_PER_CM = 96 / 2.54;

/**
 * Build the preview sheets. pictureAddress turns a picture's bytes into an
 * address an <img> can show (the caller creates these, and releases them
 * when the preview is closed).
 */
export function wordPreviewSheets(
  plans: WordPlan[],
  groups: WordPhotoGroup[],
  pictureAddress: (picture: WordPicture) => string,
): PreviewSheet[] {
  const sheets: PreviewSheet[] = [];
  const colourFor = createColourPicker();
  const margins = {
    top: MARGIN.top * PIXELS_PER_TWIP,
    right: MARGIN.right * PIXELS_PER_TWIP,
    bottom: MARGIN.bottom * PIXELS_PER_TWIP,
    left: MARGIN.left * PIXELS_PER_TWIP,
  };

  /** A blank sheet of A4, upright or sideways, with the report's margins. */
  const newSheet = (sideways: boolean, ...contents: Array<Node | false>) => {
    const width = (sideways ? PAGE.long : PAGE.short) * PIXELS_PER_TWIP;
    const height = (sideways ? PAGE.short : PAGE.long) * PIXELS_PER_TWIP;
    const element = el('div', { class: 'preview-sheet' }, ...contents);
    element.style.width = `${width}px`;
    element.style.minHeight = `${height}px`; // a long table makes the sheet longer
    element.style.padding = `${margins.top}px ${margins.right}px ${margins.bottom}px ${margins.left}px`;
    sheets.push({ element, width });
    return { roomWidth: width - margins.left - margins.right, roomHeight: height - margins.top - margins.bottom };
  };

  // ---- Part 1: the plans, one sheet each ----
  plans.forEach((plan, index) => {
    const sideways = isSideways(plan.picture);
    const planBox = el('div', { class: 'preview-plan' });
    const { roomWidth, roomHeight } = newSheet(
      sideways,
      index === 0 && el('p', { class: 'preview-heading' }, 'Floor Plan/Site Layout'),
      el('p', { class: 'preview-heading' }, plan.name),
      planBox,
    );

    // Fit the plan into the room available, as in the Word file.
    const scale = Math.min(
      roomWidth / plan.picture.width,
      (roomHeight - PLAN_HEADING_SPACE * PIXELS_PER_TWIP) / plan.picture.height,
    );
    const width = plan.picture.width * scale;
    const height = plan.picture.height * scale;
    planBox.style.width = `${width}px`;
    planBox.style.height = `${height}px`;
    planBox.style.marginLeft = `${(roomWidth - width) / 2}px`;

    const picture = el('img', { src: pictureAddress(plan.picture), alt: '' });
    picture.style.width = `${width}px`;
    picture.style.height = `${height}px`;
    planBox.append(picture);

    // The label boxes, each with its middle on the photo's spot.
    for (const box of plan.boxes) {
      const size = labelBoxSizeCm(box.text);
      const colours = colourFor(box.group);
      const label = el('span', { class: 'preview-label' }, box.text);
      label.style.width = `${size.width * PIXELS_PER_CM}px`;
      label.style.height = `${size.height * PIXELS_PER_CM}px`;
      label.style.left = `${box.x * width - (size.width * PIXELS_PER_CM) / 2}px`;
      label.style.top = `${box.y * height - (size.height * PIXELS_PER_CM) / 2}px`;
      label.style.background = `#${colours.fill}`;
      label.style.borderColor = `#${colours.line}`;
      label.style.color = `#${colours.text}`;
      planBox.append(label);
    }
  });

  // ---- Part 2: the photographs, one sheet for each plan's photos ----
  groups.forEach((group, index) => {
    newSheet(
      false,
      index === 0 && el('p', { class: 'preview-heading' }, 'Photographs'),
      el('p', { class: 'preview-subheading' }, group.heading),
      photoTable(group.photos, pictureAddress),
    );
  });

  return sheets;
}

/** The table of photographs: two to a row, with three lines of text under each. */
function photoTable(photos: WordPhoto[], pictureAddress: (picture: WordPicture) => string): HTMLElement {
  const nameWidth = TABLE_COLUMNS.name * PIXELS_PER_TWIP;
  const valueWidth = TABLE_COLUMNS.value * PIXELS_PER_TWIP;

  const table = el('table', { class: 'preview-table' });
  table.style.width = `${2 * (nameWidth + valueWidth)}px`;
  // The four columns: name and value for the left photo, name and value for the right one.
  const columns = el('colgroup');
  for (const width of [nameWidth, valueWidth, nameWidth, valueWidth]) {
    const column = el('col');
    column.style.width = `${width}px`;
    columns.append(column);
  }
  table.append(columns);

  /** The cell holding a photo (or nothing, for the empty half of an odd last row). */
  const photoCell = (photo: WordPhoto | undefined) => {
    const cell = el('td', { class: 'preview-photo', colspan: 2 });
    if (!photo) return cell;
    const scale = Math.min(
      (PHOTO_MAX_CM.width * PIXELS_PER_CM) / photo.picture.width,
      (PHOTO_MAX_CM.height * PIXELS_PER_CM) / photo.picture.height,
    );
    const picture = el('img', { src: pictureAddress(photo.picture), alt: `Photograph ${photo.label}` });
    picture.style.width = `${photo.picture.width * scale}px`;
    picture.style.height = `${photo.picture.height * scale}px`;
    cell.append(picture);
    return cell;
  };

  /** One line of text under a pair of photos, e.g. "Observation | - | Observation | -". */
  const textRow = (
    pair: Array<WordPhoto | undefined>,
    name: (photo: WordPhoto) => string,
    value: (photo: WordPhoto) => string,
  ) =>
    el(
      'tr',
      {},
      ...pair.flatMap((photo) => [
        el('td', { class: 'preview-name' }, photo ? name(photo) : ''),
        el('td', { class: 'preview-value' }, photo ? value(photo) : ''),
      ]),
    );

  for (let index = 0; index < photos.length; index += 2) {
    const pair = [photos[index], photos[index + 1]];
    table.append(
      el('tr', {}, ...pair.map(photoCell)),
      textRow(pair, (photo) => `Photograph ${photo.label}`, (photo) => photo.description || '-'),
      textRow(pair, () => 'Observation', () => '-'),
      textRow(pair, () => 'Nature of defect:', () => '-'),
    );
  }
  return table;
}
