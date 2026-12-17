import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { missingEnglish } from "../src/i18n";

/** Every text the page and the core parts show, as the key i18n.ts looks up ("…{0}…" for template literals). */
function keys(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) {
      if (name.name !== "proto") out.push(...keys(path));
      continue;
    }
    if (
      !/\.(ts|tsx)$/.test(name.name) ||
      name.name === "i18n.ts" ||
      name.name === "text.ts"
    )
      continue;
    const src = readFileSync(path, "utf8");
    for (const m of src.matchAll(/\bt\((["'])((?:(?!\1).)+)\1/g))
      out.push(m[2]);
    for (const m of src.matchAll(/\bt`([^`]*)`/g)) {
      let i = 0;
      out.push(m[1].replace(/\$\{[^}]*\}/g, () => `{${i++}}`));
    }
  }
  return out;
}

test("every text has an English one", () => {
  const found = keys(join(__dirname, "../src"));
  expect(found.length).toBeGreaterThan(50);
  expect(missingEnglish([...new Set(found)])).toEqual([]);
});
