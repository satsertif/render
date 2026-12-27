# @satsertif/render

Draw text fields onto PNG, JPEG, or PDF templates with custom TTF/OTF fonts and automatic font-size fitting. Useful for certificates, event badges, tickets, invitations, vouchers, and forms. Built on `pdf-lib` and `@pdf-lib/fontkit`.

## Install

```sh
npx jsr add @satsertif/render
```

## Usage

```ts
import { readFile, writeFile } from "node:fs/promises";
import { render } from "@satsertif/render";

const template = await readFile("template.pdf");
const font = await readFile("PlusJakartaSans-Bold.ttf");

const { pdf, overflowing, missingGlyphs } = await render({
  template: { kind: "pdf", bytes: template },
  fonts: { bold: font },
  fields: [
    {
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
    },
  ],
  values: { Name: "nadia putri lestari" },
});

await writeFile("output.pdf", pdf);
```

For PNG or JPEG templates, pass `dpi` to convert pixel dimensions to PDF points (72 pt per inch):

```ts
template: { kind: "png", bytes: pngBytes, dpi: 300 }
```

## API

### `render(input)`

Returns `Promise<{ pdf: Uint8Array; overflowing: string[]; missingGlyphs: { id: string; characters: string[] }[] }>`.

If a single-line field's text is wider than `box.width`, its font size steps down by `0.5` pt until it fits or reaches `minSize`. Any field that still exceeds `box.width` at `minSize` has its `id` included in `overflowing`. Each line, from the font's ascent to its descent, is vertically centered inside `box`, as a browser centers it; `box.height` does not trigger shrinking.

Text is spaced with the font's own kerning, as in a browser. When `letterSpacing` is not `0`, ligatures and contextual alternates are turned off, also as in a browser.

Characters that a field's font cannot draw appear as empty boxes in the PDF. `missingGlyphs` lists them by field `id`, so you can warn before sending.

Invalid fields throw an error, including a `minSize` larger than `size`.

`box` coordinates (`x`, `y`, `width`, `height`) are in PDF points measured from the top-left corner of the page.

| Option | Type | Description |
| --- | --- | --- |
| `template` | `{ kind: "pdf"; bytes: Uint8Array } \| { kind: "png" \| "jpeg"; bytes: Uint8Array; dpi: number }` | Background template. For PDF templates, the first page is embedded as vector graphics. |
| `fields` | `readonly Field[]` | Text fields to draw onto the page. |
| `fonts` | `Readonly<Record<string, Uint8Array>>` | Map of font keys to TTF/OTF font bytes. |
| `values` | `Readonly<Record<string, string>>` | Values used to replace `{{Placeholder}}` tokens in field text. |
| `titleCase` | `((text: string) => string) \| undefined` | Optional formatter used when `field.textCase` is `"title"`. Defaults to `defaultTitleCase`. |

#### `Field`

| Property | Type | Description |
| --- | --- | --- |
| `id` | `string` | Field identifier reported in `overflowing`. |
| `text` | `string` | Static text or text containing `{{key}}` placeholders. |
| `box` | `{ x: number; y: number; width: number; height: number }` | Bounding box in PDF points from the top-left of the page. |
| `font` | `string` | Key in `input.fonts`. |
| `size` | `number` | Starting font size in points. |
| `minSize` | `number` | Minimum font size in points when shrinking to fit. |
| `color` | `string` | Hex color (`#rrggbb`). |
| `align` | `"left" \| "center" \| "right"` | Horizontal alignment within `box`. |
| `letterSpacing` | `number` | Character spacing in `em` units. |
| `textCase` | `"none" \| "title" \| "upper" \| "lower"` | Text casing transform. |

### `pdfPageSize(bytes)`

Returns `Promise<{ width: number; height: number }>` in PDF points from the first page of a PDF `Uint8Array`.

### `readFontInfo(bytes)`

Reads `{ family, weight, italic }` from a TTF/OTF `Uint8Array`.

### `fillPlaceholders(text, values)`

Replaces `{{key}}` placeholders in `text` from `values`. Throws if a referenced key is missing.

### `defaultTitleCase(text)`

Converts text to title case while keeping common particles (`bin`, `binti`, `van`, `de`, `der`, `di`, `al`) lowercase.

## License

MIT
