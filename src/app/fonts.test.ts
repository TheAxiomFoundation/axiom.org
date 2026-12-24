import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { openSync } from "fontkit";
import { expect, it } from "vitest";

it("keeps Google font imports out of the build", () => {
  const files = globSync("{src,packages}/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts,mdx}", {
    exclude: ["**/node_modules/**"],
  });
  expect(files).toContain("src/app/layout.tsx");
  // Match the module specifier for static imports, re-exports and require/import().
  const google = /["'`]next\/font\/google["'`]/;
  expect(files.filter((file) => google.test(readFileSync(file, "utf8")))).toEqual([]);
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
  const font = openSync(resolve("src/app", path));
  if (font.type !== "WOFF2") throw new Error(`Expected WOFF2, got ${font.type}`);
  const required = path.includes("jetbrains-mono")
    ? [...latin, 0x102, 0x2191, 0x2193, 0xfeff]
    : latin;
  expect(required.filter((code) => !font.hasGlyphForCodePoint(code))).toEqual([]);
});
