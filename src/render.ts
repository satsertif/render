import fontkit from "@pdf-lib/fontkit";
import {
  beginText,
  endMarkedContent,
  endText,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type PDFPage,
} from "pdf-lib";
import { parseFontMetrics, type FontMetrics, type ShapedGlyph } from "./fontInfo.js";
import { defaultTitleCase, fillPlaceholders } from "./text.js";

/** Background template for rendering: a vector PDF or a PNG/JPEG image with its target DPI. */
export type Template =
  | { kind: "png" | "jpeg"; bytes: Uint8Array; dpi: number }
  | { kind: "pdf"; bytes: Uint8Array };

/** Bounding box in PDF points measured from the top-left corner of the page. */
export type Box = { x: number; y: number; width: number; height: number };

/** Text casing transform applied to a field after placeholder substitution. */
export type TextCase = "none" | "title" | "upper" | "lower";

/** Configuration for a single-line text field drawn onto the template. */
export type Field = {
  id: string;
  text: string;
  box: Box;
  font: string;
  size: number;
  minSize: number;
  color: string;
  align: "left" | "center" | "right";
  letterSpacing: number;
  textCase: TextCase;
};

/** Input accepted by {@link render}. */
export type RenderInput = {
  template: Template;
  fields: readonly Field[];
  fonts: Readonly<Record<string, Uint8Array>>;
  values: Readonly<Record<string, string>>;
  titleCase?: ((text: string) => string) | undefined;
};

/** Characters in a field that its font cannot draw. */
export type MissingGlyphs = { id: string; characters: string[] };

/** Output returned by {@link render}: the PDF bytes, overflowing field IDs, and characters the fonts cannot draw. */
export type Rendered = { pdf: Uint8Array; overflowing: string[]; missingGlyphs: MissingGlyphs[] };

type LoadedFont = {
  key: PDFName;
  metrics: FontMetrics;
};

function toTightBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
}

const fontPadding = 16;

function toPaddedBytes(bytes: Uint8Array): Uint8Array {
  const padded = new Uint8Array(bytes.byteLength + fontPadding);
  padded.set(bytes);
  return padded;
}

function applyCase(text: string, textCase: TextCase, formatTitle: (text: string) => string): string {
  switch (textCase) {
    case "none":
      return text;
    case "title":
      return formatTitle(text);
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
  }
}

function normalizeSingleLine(text: string): string {
  return text.replace(/[\r\n\t\f\v]+/g, " ");
}

function hexColor(hex: string) {
  const [, r, g, b] = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? [];
  if (!r || !g || !b) throw new Error(`Expected a #rrggbb color, got "${hex}"`);
  return rgb(parseInt(r, 16) / 255, parseInt(g, 16) / 255, parseInt(b, 16) / 255);
}

function validateField(field: Field): void {
  if (!Number.isFinite(field.size) || field.size <= 0) {
    throw new Error(`Expected a positive font size for field "${field.id}", got ${field.size}`);
  }
  if (!Number.isFinite(field.minSize) || field.minSize <= 0) {
    throw new Error(`Expected a positive minSize for field "${field.id}", got ${field.minSize}`);
  }
  if (field.minSize > field.size) {
    throw new Error(`Expected minSize (${field.minSize}) <= size (${field.size}) for field "${field.id}"`);
  }
  if (!Number.isFinite(field.box.x) || !Number.isFinite(field.box.y)) {
    throw new Error(`Expected finite box coordinates for field "${field.id}"`);
  }
  if (!Number.isFinite(field.box.width) || field.box.width < 0) {
    throw new Error(`Expected a non-negative box width for field "${field.id}", got ${field.box.width}`);
  }
  if (!Number.isFinite(field.box.height) || field.box.height < 0) {
    throw new Error(`Expected a non-negative box height for field "${field.id}", got ${field.box.height}`);
  }
  if (!Number.isFinite(field.letterSpacing)) {
    throw new Error(`Expected a finite letterSpacing for field "${field.id}", got ${field.letterSpacing}`);
  }
}

function beginActualText(text: string): PDFOperator {
  return PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), `<</ActualText ${PDFHexString.fromText(text)}>>`]);
}

function glyphOperators(glyphs: readonly ShapedGlyph[], letterSpacing: number, size: number, left: number, baseline: number): PDFOperator[] {
  let pen = 0;
  return glyphs.flatMap(({ id, advance, xOffset, yOffset }) => {
    const x = left + (pen + xOffset) * size;
    pen += advance + letterSpacing;
    return [setTextMatrix(1, 0, 0, 1, x, baseline + yOffset * size), showText(PDFHexString.of(id.toString(16).padStart(4, "0")))];
  });
}

function fittingSize(unitWidth: number, field: Pick<Field, "size" | "minSize" | "box">): number {
  if (unitWidth <= 0 || unitWidth * field.size <= field.box.width) {
    return field.size;
  }
  const exact = field.box.width / unitWidth;
  const steps = Math.ceil((field.size - exact) * 2);
  return Math.max(field.minSize, field.size - steps * 0.5);
}

async function drawBackground(document: PDFDocument, template: Template): Promise<PDFPage> {
  const bytes = toTightBytes(template.bytes);
  if (template.kind === "pdf") {
    const source = await PDFDocument.load(bytes, { updateMetadata: false });
    const firstPage = source.getPages()[0];
    if (!firstPage) throw new Error("The template PDF has no pages");
    const { width, height } = firstPage.getSize();
    const page = document.addPage([width, height]);
    if (firstPage.node.Contents()) {
      const [embedded] = await document.embedPages([firstPage]);
      if (embedded) page.drawPage(embedded);
    }
    return page;
  }
  if (!Number.isFinite(template.dpi) || template.dpi <= 0) {
    throw new Error(`Expected a positive DPI, got ${template.dpi}`);
  }
  const image = template.kind === "png" ? await document.embedPng(bytes) : await document.embedJpg(bytes);
  const scale = 72 / template.dpi;
  const page = document.addPage([image.width * scale, image.height * scale]);
  page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  return page;
}

/** Renders text fields onto a PDF, PNG, or JPEG template and returns the resulting one-page PDF. */
export async function render(input: RenderInput): Promise<Rendered> {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const page = await drawBackground(document, input.template);
  const embedded = new Map<string, LoadedFont>();
  const overflowing: string[] = [];
  const missingGlyphs: MissingGlyphs[] = [];

  for (const field of input.fields) {
    validateField(field);
    let loaded = embedded.get(field.font);
    if (!loaded) {
      const rawFontBytes = Object.hasOwn(input.fonts, field.font) ? input.fonts[field.font] : undefined;
      if (!rawFontBytes) throw new Error(`Font "${field.font}" is not loaded`);
      const fontBytes = toPaddedBytes(rawFontBytes);
      const metrics = parseFontMetrics(fontBytes);
      const pdfFont = await document.embedFont(fontBytes);
      loaded = { key: page.node.newFontDictionary(pdfFont.name, pdfFont.ref), metrics };
      embedded.set(field.font, loaded);
    }

    const rawText = fillPlaceholders(field.text, input.values);
    const text = applyCase(normalizeSingleLine(rawText), field.textCase, input.titleCase ?? defaultTitleCase);
    const { glyphs, missing } = loaded.metrics.shape(text, { ligatures: field.letterSpacing === 0 });
    if (missing.length > 0) missingGlyphs.push({ id: field.id, characters: missing });
    const unitWidth = glyphs.reduce((total, glyph) => total + glyph.advance, 0) + field.letterSpacing * Math.max(0, glyphs.length - 1);
    const size = fittingSize(unitWidth, field);
    const width = unitWidth * size;
    if (width > field.box.width) overflowing.push(field.id);

    const left =
      field.align === "left" ? field.box.x
      : field.align === "right" ? field.box.x + field.box.width - width
      : field.box.x + (field.box.width - width) / 2;
    const middle = page.getHeight() - field.box.y - field.box.height / 2;
    const baseline = middle - loaded.metrics.middleRatio * size;

    page.pushOperators(
      pushGraphicsState(),
      beginActualText(text),
      beginText(),
      setFillingColor(hexColor(field.color)),
      setFontAndSize(loaded.key, size),
      ...glyphOperators(glyphs, field.letterSpacing, size, left, baseline),
      endText(),
      endMarkedContent(),
      popGraphicsState(),
    );
  }

  return { pdf: await document.save(), overflowing, missingGlyphs };
}

/** Reads the width and height in PDF points of the first page in a PDF buffer. */
export async function pdfPageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const document = await PDFDocument.load(toTightBytes(bytes), { updateMetadata: false });
  const page = document.getPages()[0];
  if (!page) throw new Error("The PDF has no pages");
  return page.getSize();
}
