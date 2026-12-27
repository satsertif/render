import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readFontInfo } from "./fontInfo.js";
import { pdfPageSize, render, type Field } from "./render.js";
import { defaultTitleCase, fillPlaceholders } from "./text.js";

const require = createRequire(import.meta.url);
const bold = new Uint8Array(await readFile(require.resolve("@expo-google-fonts/plus-jakarta-sans/700Bold/PlusJakartaSans_700Bold.ttf")));
const semiBold = new Uint8Array(await readFile(require.resolve("@expo-google-fonts/plus-jakarta-sans/600SemiBold/PlusJakartaSans_600SemiBold.ttf")));

const openSans = new Uint8Array(await readFile(require.resolve("@expo-google-fonts/open-sans/400Regular/OpenSans_400Regular.ttf")));

const bebasNeue = new Uint8Array(await readFile(require.resolve("@expo-google-fonts/bebas-neue/400Regular/BebasNeue_400Regular.ttf")));

const oneByOnePng = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64"),
);

const oneByOneJpegRaw = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

const pooledJpeg = new Uint8Array(oneByOneJpegRaw.byteLength + 16);
pooledJpeg.set(oneByOneJpegRaw, 8);
const slicedJpeg = pooledJpeg.subarray(8, 8 + oneByOneJpegRaw.byteLength);

async function blankA4Landscape(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([842, 595]).drawRectangle({ x: 20, y: 20, width: 802, height: 555, borderWidth: 12 });
  return document.save();
}

async function emptyContentsPdf(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.addPage([842, 595]);
  return document.save();
}

const nameField: Field = {
  id: "name",
  text: "{{Name}}",
  box: { x: 120, y: 230, width: 600, height: 80 },
  font: "bold",
  size: 44,
  minSize: 24,
  color: "#0f172a",
  align: "center",
  letterSpacing: 0,
  textCase: "title",
};

async function renderSample(name: string, field: Field = nameField) {
  return render({ template: { kind: "pdf", bytes: await blankA4Landscape() }, fields: [field], fonts: { bold }, values: { Name: name } });
}

async function baselineOf(pdf: Uint8Array): Promise<number> {
  const document = await PDFDocument.load(pdf);
  const contents = document.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => document.context.lookup(ref)) : [contents];
  const operators = streams
    .filter((stream) => stream instanceof PDFRawStream)
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1"))
    .join("\n");
  return Number(/1 0 0 1 \S+ (\S+) Tm/.exec(operators)?.[1]);
}

describe("render", () => {
  it("produces a one-page PDF the size of the template", async () => {
    const { pdf, overflowing } = await renderSample("nadia putri lestari");
    const page = (await PDFDocument.load(pdf)).getPage(0);
    expect([page.getWidth(), page.getHeight()]).toEqual([842, 595]);
    expect(overflowing).toEqual([]);
  });

  it("renders onto a blank PDF page without a contents stream", async () => {
    const { pdf, overflowing } = await render({
      template: { kind: "pdf", bytes: await emptyContentsPdf() },
      fields: [nameField],
      fonts: { bold },
      values: { Name: "Nadia" },
    });
    const page = (await PDFDocument.load(pdf)).getPage(0);
    expect([page.getWidth(), page.getHeight()]).toEqual([842, 595]);
    expect(overflowing).toEqual([]);
  });

  it("renders onto PNG and sliced JPEG templates scaled by DPI", async () => {
    const pngResult = await render({
      template: { kind: "png", bytes: oneByOnePng, dpi: 72 },
      fields: [{ ...nameField, box: { x: 0, y: 0, width: 100, height: 20 }, size: 12, minSize: 8 }],
      fonts: { bold },
      values: { Name: "A" },
    });
    const pngPage = (await PDFDocument.load(pngResult.pdf)).getPage(0);
    expect([pngPage.getWidth(), pngPage.getHeight()]).toEqual([1, 1]);

    expect(slicedJpeg.byteOffset).toBe(8);
    const jpegResult = await render({
      template: { kind: "jpeg", bytes: slicedJpeg, dpi: 36 },
      fields: [{ ...nameField, box: { x: 0, y: 0, width: 100, height: 20 }, size: 12, minSize: 8 }],
      fonts: { bold },
      values: { Name: "A" },
    });
    const jpegPage = (await PDFDocument.load(jpegResult.pdf)).getPage(0);
    expect([jpegPage.getWidth(), jpegPage.getHeight()]).toEqual([2, 2]);
  });

  it("shrinks a long name instead of overflowing", async () => {
    const { overflowing } = await renderSample("Raden Ayu Siti Nurhaliza Kusumawardhani");
    expect(overflowing).toEqual([]);
  });

  it("flags text that still does not fit at the minimum size", async () => {
    const { overflowing } = await renderSample("Raden Ayu Siti Nurhaliza Kusumawardhani", { ...nameField, box: { ...nameField.box, width: 200 } });
    expect(overflowing).toEqual(["name"]);
  });

  it("centers the line on the box for fonts with any units per em", async () => {
    const template = { kind: "pdf" as const, bytes: await blankA4Landscape() };
    const baseline = async (font: Uint8Array) =>
      baselineOf((await render({ template, fields: [nameField], fonts: { bold: font }, values: { Name: "Nadia" } })).pdf);
    expect(await baseline(bold)).toBeCloseTo(325 - ((1038 - 222) / 1000 / 2) * 44, 2);
    expect(await baseline(openSans)).toBeCloseTo(325 - ((2189 - 600) / 2048 / 2) * 44, 2);
  });

  it("renders fonts whose last glyph is empty", async () => {
    const template = { kind: "pdf" as const, bytes: await blankA4Landscape() };
    const { pdf, missingGlyphs } = await render({ template, fields: [nameField], fonts: { bold: bebasNeue }, values: { Name: "Nadia" } });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    expect(missingGlyphs).toEqual([]);
  });

  it("reports characters the font cannot draw", async () => {
    const missing = async (name: string) => (await renderSample(name)).missingGlyphs;
    expect(await missing("Nadia Putri")).toEqual([]);
    expect(await missing("José Nuñez")).toEqual([]);
    expect(await missing("José".normalize("NFD"))).toEqual([]);
    expect(await missing("")).toEqual([]);
    expect(await missing("Nadia 王小王")).toEqual([{ id: "name", characters: ["王", "小"] }]);
    expect(await missing("Nadia 🎉")).toEqual([{ id: "name", characters: ["🎉"] }]);
  });

  it("supports left and right alignment, letter spacing, single-line normalization, and text casing", async () => {
    const { overflowing } = await render({
      template: { kind: "pdf", bytes: await blankA4Landscape() },
      fields: [
        { ...nameField, id: "left", align: "left", textCase: "upper", letterSpacing: 0.05 },
        { ...nameField, id: "right", align: "right", textCase: "lower" },
        { ...nameField, id: "multiline", text: "Nadia\r\nPutri\tLestari", textCase: "none" },
        { ...nameField, id: "empty", text: "", textCase: "none" },
      ],
      fonts: { bold },
      values: { Name: "Official" },
    });
    expect(overflowing).toEqual([]);
  });

  it("fails loudly on unloaded, prototype-inherited, or non-SFNT fonts", async () => {
    await expect(renderSample("Nadia", { ...nameField, font: "script" })).rejects.toThrow('Font "script" is not loaded');
    await expect(renderSample("Nadia", { ...nameField, font: "constructor" })).rejects.toThrow('Font "constructor" is not loaded');
    const fakeWoff = new Uint8Array([0x77, 0x4f, 0x46, 0x46, 0, 0, 0, 0]);
    await expect(
      render({ template: { kind: "pdf", bytes: await blankA4Landscape() }, fields: [nameField], fonts: { bold: fakeWoff }, values: { Name: "Nadia" } }),
    ).rejects.toThrow("Expected a TTF or OTF font buffer");
  });

  it("validates DPI, font sizes, box geometry, letterSpacing, and hex color", async () => {
    await expect(
      render({ template: { kind: "png", bytes: oneByOnePng, dpi: 0 }, fields: [], fonts: {}, values: {} }),
    ).rejects.toThrow("Expected a positive DPI");
    await expect(renderSample("Nadia", { ...nameField, size: 0 })).rejects.toThrow("Expected a positive font size");
    await expect(renderSample("Nadia", { ...nameField, minSize: 50 })).rejects.toThrow("Expected minSize");
    await expect(renderSample("Nadia", { ...nameField, box: { ...nameField.box, x: Number.NaN } })).rejects.toThrow("Expected finite box coordinates");
    await expect(renderSample("Nadia", { ...nameField, box: { ...nameField.box, width: -10 } })).rejects.toThrow("Expected a non-negative box width");
    await expect(renderSample("Nadia", { ...nameField, box: { ...nameField.box, height: -1 } })).rejects.toThrow("Expected a non-negative box height");
    await expect(renderSample("Nadia", { ...nameField, letterSpacing: Number.POSITIVE_INFINITY })).rejects.toThrow("Expected a finite letterSpacing");
    await expect(renderSample("Nadia", { ...nameField, color: "red" })).rejects.toThrow("Expected a #rrggbb color");
  });

  it("supports a custom titleCase formatter", async () => {
    let calledWith = "";
    const { overflowing } = await render({
      template: { kind: "pdf", bytes: await blankA4Landscape() },
      fields: [nameField],
      fonts: { bold },
      values: { Name: "nadia putri" },
      titleCase: (text) => {
        calledWith = text;
        return text.toUpperCase();
      },
    });
    expect(calledWith).toBe("nadia putri");
    expect(overflowing).toEqual([]);
  });
});

describe("pdfPageSize", () => {
  it("reads the dimensions of the first PDF page", async () => {
    expect(await pdfPageSize(await blankA4Landscape())).toEqual({ width: 842, height: 595 });
  });
});

describe("readFontInfo", () => {
  it("extracts preferred family, weight, and italic flags from TTF fonts", () => {
    expect(readFontInfo(bold)).toEqual({ family: "Plus Jakarta Sans", weight: 700, italic: false });
    expect(readFontInfo(semiBold)).toEqual({ family: "Plus Jakarta Sans", weight: 600, italic: false });
  });

  it("rejects non-TTF/OTF buffers including WOFF", () => {
    expect(() => readFontInfo(new Uint8Array([1, 2, 3]))).toThrow("Expected a TTF or OTF font buffer");
    expect(() => readFontInfo(new Uint8Array([0x77, 0x4f, 0x46, 0x46, 0, 0, 0, 0]))).toThrow("Expected a TTF or OTF font buffer");
  });
});

describe("text helpers", () => {
  it("fills placeholders and rejects missing or inherited prototype keys", () => {
    expect(fillPlaceholders("Awarded to {{ Name }}", { Name: "Nadia" })).toBe("Awarded to Nadia");
    expect(fillPlaceholders("Keep {{   }} empty", {})).toBe("Keep {{   }} empty");
    expect(() => fillPlaceholders("Hello {{Missing}}", {})).toThrow("No value for {{Missing}}");
    expect(() => fillPlaceholders("Hello {{toString}}", {})).toThrow("No value for {{toString}}");
  });

  it("handles pathological unclosed placeholders in linear time", () => {
    const input = "{{" + " ".repeat(5000) + "x";
    const start = performance.now();
    expect(fillPlaceholders(input, {})).toBe(input);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it("formats default title case across spaces, tabs, and non-breaking spaces", () => {
    expect(defaultTitleCase("AHMAD BIN ZAINAL")).toBe("Ahmad bin Zainal");
    expect(defaultTitleCase(" bin ahmad")).toBe(" Bin Ahmad");
    expect(defaultTitleCase("AHMAD\u00A0BIN\tZAINAL")).toBe("Ahmad\u00A0bin\tZainal");
  });
});
