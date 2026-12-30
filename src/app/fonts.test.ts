import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { create } from "fontkit";
import { expect, it } from "vitest";

it("keeps Google font imports out of the build", () => {
  const files = globSync("{src,packages}/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,mdx}", {
    exclude: ["**/node_modules/**"],
  });
  expect(files).toContain("src/app/layout.tsx");
  // Match the module specifier for static imports, re-exports and require/import().
  const google = /["'`]next\/font\/google["'`]/;
  expect(files.filter((file) => google.test(readFileSync(file, "utf8")))).toEqual([]);
  const sheets = globSync("{src,packages}/**/*.css", { exclude: ["**/node_modules/**"] });
  expect(sheets).toContain("src/app/fonts.css");
  expect(
    sheets.filter((file) => /fonts\.(googleapis|gstatic)\.com/.test(readFileSync(file, "utf8"))),
  ).toEqual([]);
});

const layout = readFileSync("src/app/layout.tsx", "utf8");
const paths = Array.from(layout.matchAll(/\b(?:src|path):\s*["']([^"']+)["']/g), (m) => m[1]);

// Printable ASCII, Latin-1 and the additional characters in both Latin cmaps.
const latin = [
  ...Array.from({ length: 95 }, (_, i) => 0x20 + i),
  ...Array.from({ length: 96 }, (_, i) => 0xa0 + i),
  0x131, 0x152, 0x153, 0x2bc, 0x2c6, 0x2da, 0x2dc,
  0x300, 0x301, 0x303, 0x304, 0x308, 0x309, 0x323,
  ...Array.from("–—‘’‚“”„•…′″‹›⁄€™−∕", (c) => c.charCodeAt(0)),
];

it("ships one variable mono face and both Newsreader styles", () => {
  expect(paths.map((path) => basename(path)).sort()).toEqual([
    "jetbrains-mono-latin-wght-normal.woff2",
    "newsreader-latin-400-italic.woff2",
    "newsreader-latin-400-normal.woff2",
  ]);
});

it.each(paths)("loads a Latin WOFF2 from %s", (path) => {
  const font = create(readFileSync(resolve("src/app", path)));
  if (font.type !== "WOFF2") throw new Error(`Expected WOFF2, got ${font.type}`);
  const required = path.includes("jetbrains-mono")
    ? [...latin, 0x102, 0x2191, 0x2193, 0xfeff]
    : latin;
  expect(required.filter((code) => !font.hasGlyphForCodePoint(code))).toEqual([]);
});

const css = readFileSync("src/app/fonts.css", "utf8");
const inRange = (range: string, code: number) =>
  range.split(",").some((part) => {
    const [from, to = from] = part.trim().replace("U+", "").split("-");
    return code >= parseInt(from, 16) && code <= parseInt(to, 16);
  });
const faces = Array.from(css.matchAll(/@font-face \{([^}]*)\}/g), ([, body]) => {
  const get = (name: string) =>
    body.match(new RegExp(`\\b${name}:\\s*([^;]+);`))?.[1].replaceAll('"', "") ?? "";
  return {
    family: get("font-family"),
    style: get("font-style"),
    range: get("unicode-range"),
    path: body.match(/url\("([^"]+)"\)/)?.[1],
  };
});

// What Google's stylesheet also served: the search palette's λ, daggers and
// macrons in corpus text, and other scripts in code.
it.each([
  ["JetBrains Mono Extended", "normal", "λƒ†łāĆệЖ"],
  ["Newsreader Extended", "normal", "ƒ†łāĆệ"],
  ["Newsreader Extended", "italic", "ƒ†łāĆệ"],
])("%s (%s) holds the characters outside Latin", (family, style, characters) => {
  const own = faces.filter((face) => face.family === family && face.style === style);
  for (const character of characters) {
    const code = character.codePointAt(0)!;
    const face = own.find(({ range }) => inRange(range, code));
    expect(face, character).toBeDefined();
    const font = create(readFileSync(resolve("src/app", face!.path!)));
    if (font.type !== "WOFF2") throw new Error(`Expected WOFF2, got ${font.type}`);
    expect(font.hasGlyphForCodePoint(code), character).toBe(true);
  }
});

it("limits each Latin file to its own characters", () => {
  // Without a range a browser composes "Ć" from the Latin file's C and accent.
  const ranges = Array.from(layout.matchAll(/prop: "unicode-range",\s*value:\s*"([^"]+)"/g), (m) => m[1]);
  expect(ranges).toHaveLength(2);
  for (const range of ranges) {
    expect(latin.filter((code) => code < 0x100 && !inRange(range, code))).toEqual([]);
    expect(Array.from("λłāĆ→").filter((c) => inRange(range, c.codePointAt(0)!))).toEqual([]);
  }
});

it("falls back from the web fonts to the system face that matches each", () => {
  expect(layout).toContain('import "./fonts.css";');
  expect(css).toMatch(/"Newsreader Fallback";\s*src: local\("Times New Roman"\)/);
  expect(css).toMatch(/"JetBrains Mono Fallback";\s*src: local\("Arial"\)/);
  expect(css).toMatch(
    /--font-mono: var\(--font-mono-latin\), "JetBrains Mono Extended", "JetBrains Mono Fallback";/,
  );
  expect(css).toMatch(
    /--font-serif: var\(--font-serif-latin\), "Newsreader Extended", "Newsreader Fallback";/,
  );
  expect(layout.match(/variable: "([^"]+)"/g)).toEqual([
    'variable: "--font-mono-latin"',
    'variable: "--font-serif-latin"',
  ]);
});
