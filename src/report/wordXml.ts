// Writing a Microsoft Word document.
//
// A .docx file is a zip file holding a handful of text files written in XML
// (a tagged format, like HTML). The main one, word/document.xml, lists the
// paragraphs, tables and pictures in order. This file writes those XML texts
// for the SitePin report; buildWordReport.ts gathers the content and zips them.
//
// The layout follows the inspection report the app's owner supplied as a model:
//   1. "Floor Plan/Site Layout": each plan as a picture, with a small coloured
//      box at every photo position showing the photo label ("1.5"). The boxes
//      are real Word text boxes, so they can be dragged to tidy up overlaps.
//   2. "Photographs": tables with two photos side by side, and under each one
//      the lines "Photograph 1.5", "Observation" and "Nature of defect:".
//
// Sizes in Word files come in two odd units:
//   - "twips": 1/20 of a point, 567 to a centimetre (page and table sizes)
//   - "EMU":   360,000 to a centimetre (pictures and text boxes)
//
// Nothing here touches the screen or the database, which also lets the same
// code be run on the laptop to check its output in Word.

// ---- What goes into the report -------------------------------------------------

/** A picture: JPEG bytes and its size in pixels. */
export interface WordPicture {
  jpeg: ArrayBuffer | Uint8Array;
  width: number;
  height: number;
}

/** One plan page. */
export interface WordPlan {
  name: string;
  picture: WordPicture;
  boxes: WordLabelBox[];
}

/** One label box on a plan. */
export interface WordLabelBox {
  /** What the box says, e.g. "1.5" or "1.5-1.7". */
  text: string;
  /** Position as fractions of the plan picture, from its top-left corner. */
  x: number;
  y: number;
  /** Boxes with the same group (the label prefix) get the same colour. */
  group: string;
}

/** One photo in the "Photographs" part. */
export interface WordPhoto {
  /** e.g. "1.5" */
  label: string;
  description: string;
  picture: WordPicture;
}

/** The photos of one plan, under a heading. */
export interface WordPhotoGroup {
  heading: string;
  photos: WordPhoto[];
}

// ---- Units and page layout -------------------------------------------------------

const TWIPS_PER_CM = 567;
const EMU_PER_CM = 360000;
const EMU_PER_TWIP = EMU_PER_CM / TWIPS_PER_CM;

// The layout rules below are "export"ed so that the on-screen preview
// (wordPreview.ts) lays the report out by exactly the same rules.

/** A4 paper and the margins of the model report, in twips. */
export const PAGE = { short: 11906, long: 16838 };
export const MARGIN = { top: 1440, right: 1296, bottom: 1008, left: 1584 };
/** Space kept free on a plan page for its headings, in twips (3 cm). */
export const PLAN_HEADING_SPACE = 1700;
/** Widths of the photograph table's columns, in twips: the name ("Observation") and its value. */
export const TABLE_COLUMNS = { name: 1814, value: 2699 };

/** The widest and tallest a photo is shown in its table cell, in centimetres. */
export const PHOTO_MAX_CM = { width: 7.4, height: 9.9 };
const PHOTO_MAX_WIDTH = PHOTO_MAX_CM.width * EMU_PER_CM;
const PHOTO_MAX_HEIGHT = PHOTO_MAX_CM.height * EMU_PER_CM;

/** Colours of the model report: blue for headings and for the text to be filled in. */
const BLUE = '4472C4';
const BLACK = '000000';

/** A wide plan gets a page turned sideways, so it can be shown larger. */
export function isSideways(picture: { width: number; height: number }): boolean {
  return picture.width > picture.height * 1.15;
}

/** The size of a label box in centimetres: wider for longer text such as "1.5-1.7". */
export function labelBoxSizeCm(text: string): { width: number; height: number } {
  return { width: Math.max(1.0, 0.3 + 0.2 * text.length), height: 0.5 };
}

/**
 * Makes the function that decides each label box's colours: every label
 * prefix gets its own set, in the order the prefixes first appear.
 */
export function createColourPicker(): (group: string) => (typeof BOX_COLOURS)[number] {
  const colourOfGroup = new Map<string, (typeof BOX_COLOURS)[number]>();
  return (group) => {
    if (!colourOfGroup.has(group)) {
      colourOfGroup.set(group, BOX_COLOURS[colourOfGroup.size % BOX_COLOURS.length]!);
    }
    return colourOfGroup.get(group)!;
  };
}

/** Label box colours, one set per label prefix (they repeat if there are more prefixes). */
const BOX_COLOURS = [
  { fill: 'E2F6D9', line: '70AD47', text: '0070C0' }, // green
  { fill: 'FBE4D5', line: 'ED7D31', text: 'EE0000' }, // pink
  { fill: 'DEEAF6', line: '0070C0', text: '4472C4' }, // blue
  { fill: 'FFF2CC', line: 'FFC000', text: 'ED7D31' }, // yellow
  { fill: 'EADCF4', line: '7030A0', text: '7030A0' }, // purple
  { fill: 'EDEDED', line: '7F7F7F', text: '404040' }, // grey
];

// ---- The files of the document ----------------------------------------------------

/**
 * Write every file that goes into the .docx.
 * Answers a list of [path inside the zip, contents].
 */
export function wordReportFiles(
  plans: WordPlan[],
  groups: WordPhotoGroup[],
): Array<[string, string | ArrayBuffer | Uint8Array]> {
  // Pictures are stored as separate files and referred to by an id ("rId5").
  const pictures: Array<{ id: string; path: string; data: ArrayBuffer | Uint8Array }> = [];
  const addPicture = (picture: WordPicture): string => {
    const number = pictures.length + 1;
    pictures.push({ id: `rIdImage${number}`, path: `media/image${number}.jpg`, data: picture.jpeg });
    return `rIdImage${number}`;
  };
  // Every picture and box in a Word file needs its own number.
  let nextDrawingId = 1;
  const drawingId = () => nextDrawingId++;

  // Which colour each label prefix gets, in order of first appearance.
  const colourFor = createColourPicker();

  const body: string[] = [];

  // ---- Part 1: the plans, one page each ----
  plans.forEach((plan, index) => {
    const sideways = isSideways(plan.picture);
    const pageWidth = sideways ? PAGE.long : PAGE.short;
    const pageHeight = sideways ? PAGE.short : PAGE.long;
    const roomWidth = (pageWidth - MARGIN.left - MARGIN.right) * EMU_PER_TWIP;
    const roomHeight = (pageHeight - MARGIN.top - MARGIN.bottom - PLAN_HEADING_SPACE) * EMU_PER_TWIP;

    // Fit the picture into the room available, keeping its proportions.
    const scale = Math.min(roomWidth / plan.picture.width, roomHeight / plan.picture.height);
    const width = Math.round(plan.picture.width * scale);
    const height = Math.round(plan.picture.height * scale);
    const indent = Math.round((roomWidth - width) / 2); // centres the picture

    if (index === 0) body.push(heading('Floor Plan/Site Layout', 24, BLUE));
    body.push(heading(plan.name, 24, BLUE));

    // The label boxes float over the picture. Each is placed so that its
    // middle sits on the photo's spot.
    const boxes = plan.boxes.map((box) => {
      const size = labelBoxSizeCm(box.text);
      const boxWidth = Math.round(size.width * EMU_PER_CM);
      const boxHeight = Math.round(size.height * EMU_PER_CM);
      return labelBox({
        id: drawingId(),
        text: box.text,
        left: Math.round(indent + box.x * width - boxWidth / 2),
        top: Math.round(box.y * height - boxHeight / 2),
        width: boxWidth,
        height: boxHeight,
        colours: colourFor(box.group),
      });
    });

    body.push(
      `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:ind w:left="${Math.round(indent / EMU_PER_TWIP)}"/></w:pPr>` +
        boxes.join('') +
        inlinePicture(addPicture(plan.picture), width, height, drawingId(), plan.name) +
        `</w:p>`,
    );
    // Each plan is a "section" of its own, because a section is what carries
    // the page direction. The section's settings sit in its last paragraph.
    body.push(`<w:p><w:pPr><w:rPr><w:sz w:val="2"/></w:rPr>${sectionSettings(sideways)}</w:pPr></w:p>`);
  });

  // ---- Part 2: the photographs ----
  body.push(heading('Photographs', 24, BLUE));
  groups.forEach((group, index) => {
    // Each plan's photographs start on a new page (the first follows the heading).
    body.push(heading(group.heading, 20, BLACK, index > 0));
    body.push(photoTable(group.photos, addPicture, drawingId));
    body.push('<w:p/>');
  });
  if (groups.length === 0) body.push(paragraph(run('No photographs.', { size: 20 })));

  // The last section's settings come at the very end of the document.
  body.push(sectionSettings(false));

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    ` xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"` +
    ` xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"` +
    ` xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"` +
    ` xmlns:v="urn:schemas-microsoft-com:vml"` +
    ` xmlns:o="urn:schemas-microsoft-com:office:office">` +
    `<w:body>${body.join('')}</w:body></w:document>`;

  // The list of other files the document refers to: styles, footer, pictures.
  const relationships =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>` +
    pictures
      .map(
        (picture) =>
          `<Relationship Id="${picture.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${picture.path}"/>`,
      )
      .join('') +
    `</Relationships>`;

  return [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', PACKAGE_RELATIONSHIPS],
    ['word/document.xml', documentXml],
    ['word/_rels/document.xml.rels', relationships],
    ['word/styles.xml', STYLES],
    ['word/footer1.xml', FOOTER],
    ...pictures.map((picture): [string, ArrayBuffer | Uint8Array] => [`word/${picture.path}`, picture.data]),
  ];
}

// ---- Building blocks ----------------------------------------------------------------

/** Make text safe to put inside XML: its special characters are written as codes. */
function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '') // control characters XML forbids
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A piece of text with its look. Size is in half-points (16 = 8pt), as Word counts it. */
function run(text: string, look: { size: number; bold?: boolean; colour?: string }): string {
  return (
    `<w:r><w:rPr>${look.bold ? '<w:b/>' : ''}<w:color w:val="${look.colour ?? BLACK}"/>` +
    `<w:sz w:val="${look.size}"/><w:szCs w:val="${look.size}"/></w:rPr>` +
    `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
  );
}

/** A paragraph. "settings" are extra paragraph settings in Word's own notation. */
function paragraph(contents: string, settings = ''): string {
  return `<w:p><w:pPr>${settings}</w:pPr>${contents}</w:p>`;
}

/** A bold heading that stays on the same page as what follows it. */
function heading(text: string, size: number, colour: string, startNewPage = false): string {
  return paragraph(
    run(text, { size, bold: true, colour }),
    `<w:keepNext/>${startNewPage ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="120" w:after="120"/>`,
  );
}

/** Page size, margins, footer and page numbering for one section of the document. */
function sectionSettings(sideways: boolean): string {
  const size = sideways
    ? `<w:pgSz w:w="${PAGE.long}" w:h="${PAGE.short}" w:orient="landscape"/>`
    : `<w:pgSz w:w="${PAGE.short}" w:h="${PAGE.long}"/>`;
  return (
    `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/>${size}` +
    `<w:pgMar w:top="${MARGIN.top}" w:right="${MARGIN.right}" w:bottom="${MARGIN.bottom}" w:left="${MARGIN.left}"` +
    ` w:header="450" w:footer="720" w:gutter="0"/>` +
    `<w:pgNumType w:fmt="lowerRoman"/></w:sectPr>`
  );
}

/** A picture placed in the line of text, at the given size in EMU. */
function inlinePicture(pictureId: string, width: number, height: number, id: number, name: string): string {
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${width}" cy="${height}"/><wp:docPr id="${id}" name="${escapeXml(name).slice(0, 60)}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="picture${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${pictureId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

/**
 * A small coloured text box floating over the page. left/top are measured in
 * EMU from the left edge of the text area and the top of the paragraph it
 * belongs to (the paragraph holding the plan picture).
 *
 * It is written twice, as Word itself does: once in the current notation and
 * once in an older one ("VML") for programs that only understand that.
 */
function labelBox(box: {
  id: number;
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
  colours: (typeof BOX_COLOURS)[number];
}): string {
  const text =
    `<w:txbxContent><w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="center"/></w:pPr>` +
    run(box.text, { size: 18, bold: true, colour: box.colours.text }) +
    `</w:p></w:txbxContent>`;
  const points = (emu: number) => (emu / 12700).toFixed(1);

  return (
    `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>` +
    `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251659264 + box.id}"` +
    ` behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="column"><wp:posOffset>${box.left}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="paragraph"><wp:posOffset>${box.top}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${box.width}" cy="${box.height}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
    `<wp:docPr id="${box.id}" name="Label ${escapeXml(box.text)}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">` +
    `<wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr>` +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${box.width}" cy="${box.height}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="${box.colours.fill}"/></a:solidFill>` +
    `<a:ln w="9525"><a:solidFill><a:srgbClr val="${box.colours.line}"/></a:solidFill></a:ln></wps:spPr>` +
    `<wps:txbx>${text}</wps:txbx>` +
    `<wps:bodyPr rot="0" vert="horz" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" anchorCtr="0">` +
    `<a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice>` +
    `<mc:Fallback><w:pict><v:rect id="Label${box.id}" style="position:absolute;` +
    `margin-left:${points(box.left)}pt;margin-top:${points(box.top)}pt;` +
    `width:${points(box.width)}pt;height:${points(box.height)}pt;z-index:${box.id};` +
    `mso-position-horizontal-relative:text;mso-position-vertical-relative:text;v-text-anchor:middle"` +
    ` fillcolor="#${box.colours.fill}" strokecolor="#${box.colours.line}" strokeweight=".75pt">` +
    `<v:textbox inset="0,0,0,0">${text}</v:textbox></v:rect></w:pict></mc:Fallback>` +
    `</mc:AlternateContent></w:r>`
  );
}

/**
 * The table of photographs: two photos to a row, and under each photo three
 * lines - "Photograph 1.5" with its description, "Observation" and
 * "Nature of defect:". The last two are left as "-" to be filled in in Word.
 */
function photoTable(
  photos: WordPhoto[],
  addPicture: (picture: WordPicture) => string,
  drawingId: () => number,
): string {
  // Four columns: name and value for the left photo, name and value for the right one.
  const nameWidth = TABLE_COLUMNS.name; // 3.2 cm
  const valueWidth = TABLE_COLUMNS.value; // 4.76 cm
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;

  /** One cell. "span" = how many of the four columns it covers. */
  const cell = (contents: string, width: number, span = 1) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}` +
    `<w:vAlign w:val="center"/></w:tcPr>${contents}</w:tc>`;
  // "keepNext" asks Word to keep a row on the same page as the row after it,
  // so a photo is never separated from its three lines of text.
  const row = (cells: string, minHeight = 0) =>
    `<w:tr><w:trPr><w:cantSplit/>${minHeight ? `<w:trHeight w:val="${minHeight}"/>` : ''}</w:trPr>${cells}</w:tr>`;
  const textCell = (text: string, width: number, look: { bold?: boolean; colour?: string }, keep: boolean) =>
    cell(paragraph(run(text, { size: 16, ...look }), keep ? '<w:keepNext/>' : ''), width);

  /** The cell holding a photo (or nothing, for the empty half of an odd last row). */
  const photoCell = (photo: WordPhoto | undefined) => {
    if (!photo) return cell(paragraph('', '<w:keepNext/>'), nameWidth + valueWidth, 2);
    const scale = Math.min(PHOTO_MAX_WIDTH / photo.picture.width, PHOTO_MAX_HEIGHT / photo.picture.height);
    const picture = inlinePicture(
      addPicture(photo.picture),
      Math.round(photo.picture.width * scale),
      Math.round(photo.picture.height * scale),
      drawingId(),
      `Photograph ${photo.label}`,
    );
    return cell(
      paragraph(picture, '<w:keepNext/><w:spacing w:before="60" w:after="60"/><w:jc w:val="center"/>'),
      nameWidth + valueWidth,
      2,
    );
  };

  /** One line of text under a pair of photos, e.g. "Observation | - | Observation | -". */
  const textRow = (name: (photo: WordPhoto) => string, value: (photo: WordPhoto) => string, keep: boolean, pair: Array<WordPhoto | undefined>) =>
    row(
      pair
        .map((photo) =>
          photo
            ? textCell(name(photo), nameWidth, { bold: true }, keep) +
              textCell(value(photo), valueWidth, { colour: BLUE }, keep)
            : textCell('', nameWidth, {}, keep) + textCell('', valueWidth, {}, keep),
        )
        .join(''),
      283,
    );

  const rows: string[] = [];
  for (let index = 0; index < photos.length; index += 2) {
    const pair = [photos[index], photos[index + 1]];
    rows.push(row(pair.map(photoCell).join('')));
    rows.push(textRow((photo) => `Photograph ${photo.label}`, (photo) => photo.description || '-', true, pair));
    rows.push(textRow(() => 'Observation', () => '-', true, pair));
    rows.push(textRow(() => 'Nature of defect:', () => '-', false, pair));
  }

  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${2 * (nameWidth + valueWidth)}" w:type="dxa"/>` +
    `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid><w:gridCol w:w="${nameWidth}"/><w:gridCol w:w="${valueWidth}"/>` +
    `<w:gridCol w:w="${nameWidth}"/><w:gridCol w:w="${valueWidth}"/></w:tblGrid>` +
    rows.join('') +
    `</w:tbl>`
  );
}

// ---- The fixed files ------------------------------------------------------------------

/** Tells Word what kind of file each part of the zip is. */
const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Default Extension="jpg" ContentType="image/jpeg"/>` +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
  `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
  `</Types>`;

/** Points Word at the main document inside the zip. */
const PACKAGE_RELATIONSHIPS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
  `</Relationships>`;

/** The document's defaults: Arial 10pt, no extra space between paragraphs. */
const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:docDefaults><w:rPrDefault><w:rPr>` +
  `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-SG"/>` +
  `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  `</w:styles>`;

/** The foot of every page: a line, and the page number on the right, as in the model report. */
const FOOTER =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="1" w:color="auto"/></w:pBdr><w:jc w:val="right"/></w:pPr>` +
  `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>` +
  `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
  `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>` +
  `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>i</w:t></w:r>` +
  `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
