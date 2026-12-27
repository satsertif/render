/// <reference lib="dom" />
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFDocument } from "pdf-lib";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { render, type Field } from "./render.js";
import { glyphPositions } from "./testing.js";

const require = createRequire(import.meta.url);
const fonts = [
  "plus-jakarta-sans/700Bold/PlusJakartaSans_700Bold.ttf",
  "open-sans/400Regular/OpenSans_400Regular.ttf",
  "bebas-neue/400Regular/BebasNeue_400Regular.ttf",
  "playfair-display/400Regular/PlayfairDisplay_400Regular.ttf",
  "great-vibes/400Regular/GreatVibes_400Regular.ttf",
  "pacifico/400Regular/Pacifico_400Regular.ttf",
];
const texts = ["Nadia Putri Lestari", "AVA TOYIB WAHYU", "Muhammad Rizky Aditya Pratama Wijaya To Avante", "Ayu Tri Wati, S.Tr.Kom., M.T."];
const spacings = [0, 0.06, -0.03];
const box = { x: 71, y: 250, width: 700, height: 80 };
const size = 24;
const zoom = 20;

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
  page = await browser.newPage();
});

afterAll(() => browser.close());

async function loadFont(bytes: Uint8Array) {
  await page.setContent(`<style>
    @font-face { font-family: tested; src: url(data:font/ttf;base64,${Buffer.from(bytes).toString("base64")}); }
    p { position: absolute; margin: 0; white-space: nowrap; font-family: tested; font-size: ${size * zoom}px; }
    i { display: inline-block; }
  </style><p></p>`);
  await page.evaluate((font) => document.fonts.load(font), `${size}px tested`);
}

async function browserLayout(text: string, letterSpacing: number) {
  const measured = await page.evaluate(
    ([content, spacing]) => {
      const line = document.querySelector("p");
      if (!line) throw new Error("The test page has no line");
      line.style.letterSpacing = `${spacing}em`;
      line.textContent = content;
      const width = line.getBoundingClientRect().width;
      const baseline = line.appendChild(document.createElement("i"));
      const { top, bottom } = line.getBoundingClientRect();
      return { width, belowMiddle: baseline.getBoundingClientRect().bottom - (top + bottom) / 2 };
    },
    [text, letterSpacing] as const,
  );
  return { width: measured.width / zoom - letterSpacing * size, belowMiddle: measured.belowMiddle / zoom };
}

async function pdfLayout(font: Uint8Array, text: string, letterSpacing: number) {
  const document = await PDFDocument.create();
  document.addPage([842, 595]);
  const template = { kind: "pdf" as const, bytes: await document.save() };
  const field: Omit<Field, "align"> = { id: "name", text, box, font: "tested", size, minSize: size, color: "#000000", letterSpacing, textCase: "none" };
  const start = async (align: Field["align"]) => {
    const { pdf } = await render({ template, fields: [{ ...field, align }], fonts: { tested: font }, values: {} });
    const [first] = await glyphPositions(pdf);
    if (!first) throw new Error("The PDF has no text");
    return first;
  };
  const [left, right] = [await start("left"), await start("right")];
  return { width: box.width - (right.x - left.x), belowMiddle: 595 - box.y - box.height / 2 - left.y };
}

describe("browser preview", () => {
  it.each(fonts)("matches the PDF in %s", async (path) => {
    const font = new Uint8Array(await readFile(require.resolve(`@expo-google-fonts/${path}`)));
    await loadFont(font);
    for (const text of texts) {
      for (const letterSpacing of spacings) {
        const [preview, printed] = [await browserLayout(text, letterSpacing), await pdfLayout(font, text, letterSpacing)];
        const label = `${text} with letter spacing ${letterSpacing}`;
        expect(Math.abs(printed.width - preview.width), `width of ${label}`).toBeLessThan(0.2);
        expect(Math.abs(printed.belowMiddle - preview.belowMiddle), `baseline of ${label}`).toBeLessThan(0.1);
      }
    }
  });
});
