import fontkit from "@pdf-lib/fontkit";

/** Metadata extracted from a TTF or OTF font buffer. */
export type FontInfo = {
  family: string;
  weight: number;
  italic: boolean;
};

export type FontMetrics = {
  ascentRatio: number;
  glyphCount: (text: string) => number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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
  const unitsPerEm = typeof font.unitsPerEm === "number" && font.unitsPerEm > 0 ? font.unitsPerEm : 1000;
  const layout = font.layout;

  return {
    ascentRatio: ascent / unitsPerEm,
    glyphCount: (text: string): number => {
      if (typeof layout !== "function") return [...text].length;
      const run: unknown = Reflect.apply(layout, font, [text]);
      if (!isRecord(run) || !Array.isArray(run.glyphs)) return [...text].length;
      return run.glyphs.length;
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
