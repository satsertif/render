import fontkit from "@pdf-lib/fontkit";

/** Metadata extracted from a TTF or OTF font buffer. */
export type FontInfo = {
  family: string;
  weight: number;
  italic: boolean;
};

export type ShapedGlyph = {
  id: number;
  advance: number;
  xOffset: number;
  yOffset: number;
};

export type ShapedText = {
  glyphs: ShapedGlyph[];
  missing: string[];
};

export type FontMetrics = {
  middleRatio: number;
  shape: (text: string, options: { ligatures: boolean }) => ShapedText;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNumber(record: unknown, key: string): number {
  const value = isRecord(record) ? record[key] : undefined;
  if (typeof value !== "number") throw new Error(`Expected the font to provide a numeric ${key}`);
  return value;
}

function readNamedString(font: Record<string, unknown>, key: string): string {
  const getName = font.getName;
  if (typeof getName !== "function") return "";
  const value: unknown = Reflect.apply(getName, font, [key]);
  return typeof value === "string" ? value.trim() : "";
}

export function assertSfntFont(bytes: Uint8Array): void {
  if (bytes.byteLength < 4) {
    throw new Error("Expected a TTF or OTF font buffer");
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  const isTtf = b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00;
  const isAppleTtf = b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65;
  const isOtf = b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f;
  if (!isTtf && !isAppleTtf && !isOtf) {
    throw new Error("Expected a TTF or OTF font buffer");
  }
}

export function parseFontMetrics(bytes: Uint8Array): FontMetrics {
  assertSfntFont(bytes);
  const font: unknown = fontkit.create(bytes);
  if (!isRecord(font)) {
    throw new Error("Expected a TTF or OTF font buffer");
  }

  const ascent = typeof font.ascent === "number" ? font.ascent : 0;
  const descent = typeof font.descent === "number" ? font.descent : 0;
  const unitsPerEm = typeof font.unitsPerEm === "number" && font.unitsPerEm > 0 ? font.unitsPerEm : 1000;
  const { layout, hasGlyphForCodePoint } = font;
  const canDraw = (character: string) =>
    typeof hasGlyphForCodePoint !== "function" || Boolean(Reflect.apply(hasGlyphForCodePoint, font, [character.codePointAt(0)]));

  return {
    middleRatio: (ascent + descent) / 2 / unitsPerEm,
    shape: (text, { ligatures }) => {
      if (typeof layout !== "function") throw new Error("Expected a font that can lay out text");
      const run: unknown = Reflect.apply(layout, font, [text, { liga: ligatures, clig: ligatures, calt: ligatures }]);
      if (!isRecord(run) || !Array.isArray(run.glyphs) || !Array.isArray(run.positions)) throw new Error("Expected a font that can lay out text");
      const { positions } = run;
      const glyphs = run.glyphs.map((glyph, index) => ({
        id: readNumber(glyph, "id"),
        advance: readNumber(positions[index], "xAdvance") / unitsPerEm,
        xOffset: readNumber(positions[index], "xOffset") / unitsPerEm,
        yOffset: readNumber(positions[index], "yOffset") / unitsPerEm,
      }));
      const drawsPlaceholder = glyphs.some((glyph) => glyph.id === 0);
      return { glyphs, missing: drawsPlaceholder ? [...new Set(text)].filter((character) => !canDraw(character)) : [] };
    },
  };
}

/** Reads the family name, weight, and italic flag from a TTF or OTF font buffer. */
export function readFontInfo(bytes: Uint8Array): FontInfo {
  assertSfntFont(bytes);
  const font: unknown = fontkit.create(bytes);
  if (!isRecord(font)) {
    throw new Error("Expected a TTF or OTF font buffer");
  }

  const preferredFamily = readNamedString(font, "preferredFamily");
  const fallbackFamily = typeof font.familyName === "string" ? font.familyName.trim() : "";
  const family = preferredFamily || fallbackFamily;
  if (!family) {
    throw new Error("Font has no family name");
  }

  const preferredSubfamily = readNamedString(font, "preferredSubfamily");
  const fallbackSubfamily = typeof font.subfamilyName === "string" ? font.subfamilyName : "";
  const subfamily = preferredSubfamily || fallbackSubfamily;
  const os2 = isRecord(font["OS/2"]) ? font["OS/2"] : undefined;
  const weightClass = typeof os2?.usWeightClass === "number" ? os2.usWeightClass : undefined;
  let italicAngle = 0;
  try {
    if (typeof font.italicAngle === "number") italicAngle = font.italicAngle;
  } catch {
    italicAngle = 0;
  }

  return {
    family,
    weight: weightClass ?? (/bold/i.test(subfamily) ? 700 : 400),
    italic: /italic|oblique/i.test(subfamily) || italicAngle !== 0,
  };
}
