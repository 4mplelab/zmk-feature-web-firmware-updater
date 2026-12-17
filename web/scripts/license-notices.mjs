// Copied from 4mplelab/keebline scripts/license-notices.mjs (MIT, the same author), without its Keebline-only parts.
// Third-party licence notices for a site or app built with Vite (shared by 4mple Lab's apps through Keebline): every npm package that ends up in the bundle, with its
// licence and notice files, written as licenses.txt next to index.html. The dev server answers licenses.txt too,
// from the packages the app depends on (it has no bundle to look at; the list may be a little longer). MIT, ISC, Apache-2.0 and the like ask
// for their notices to go with every copy, and the minified bundle drops the comments that carried them.
// include: packages in the output that are not JS modules (Tailwind's CSS). extra: more text to add at the end
// (the files of things copied into the source, another bundle's notices).
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const NOTICE_FILE = /^(licen[cs]e|copying|notice)/i;

const author = (pkg) =>
  typeof pkg.author === "string" ? pkg.author : pkg.author?.name;

/** The package folder a bundled file is in (…/node_modules/@scope/name or …/node_modules/name), or null. */
function packageDir(file) {
  const parts = file.split(sep);
  const i = parts.lastIndexOf("node_modules");
  if (i < 0 || i + 1 >= parts.length) return null;
  const n = parts[i + 1].startsWith("@") ? 3 : 2;
  return parts.slice(0, i + n).join(sep);
}

/** The text of licenses.txt for these package folders. */
export function noticesOf(dirs, extra) {
  const packages = new Map();
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const key = `${pkg.name}@${pkg.version}`;
    if (packages.has(key)) continue;
    const files = readdirSync(dir)
      .filter((f) => NOTICE_FILE.test(f) && statSync(join(dir, f)).isFile())
      .sort();
    packages.set(key, {
      pkg,
      texts: files.map((f) => readFileSync(join(dir, f), "utf8").trim()),
    });
  }
  const sections = [...packages.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, { pkg, texts }]) =>
      [
        `${key} ${/^\(/.test(pkg.license ?? "") ? pkg.license : `(${pkg.license ?? "see below"})`}${pkg.homepage ? `\n${pkg.homepage}` : ""}`,
        texts.length
          ? texts.join("\n\n")
          : `${pkg.license ?? "Unknown"} licence${author(pkg) ? `, by ${author(pkg)}` : ""} (the package has no licence file).`,
      ].join("\n\n")
    );
  const rule = "\n\n" + "-".repeat(78) + "\n\n";
  return (
    [
      "Third-party software in this site, and their licences.",
      ...sections,
      ...extra,
    ].join(rule) + "\n"
  );
}

/** Where Node finds a package from a folder: the nearest node_modules/<name> up the tree. */
function resolveFrom(from, name) {
  for (let d = from; ; d = dirname(d)) {
    const dir = join(d, "node_modules", name);
    if (existsSync(join(dir, "package.json"))) return dir;
    if (dirname(d) === d) return null;
  }
}

/** The npm packages the app (and its workspace packages) needs at run time, with theirs, all the way down. */
export function dependencyDirs(root) {
  const dirs = new Set(),
    seen = new Set();
  const visit = (dir, ownCode) => {
    const real = realpathSync(dir);
    if (seen.has(real)) return;
    seen.add(real);
    // Workspace packages (Keebline) are our own code, covered by its licence; npm packages are listed.
    if (!ownCode && real.split(sep).includes("node_modules")) dirs.add(dir);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    // Optional peers are not part of the app.
    const peers = Object.keys(pkg.peerDependencies ?? {}).filter(
      (name) => !pkg.peerDependenciesMeta?.[name]?.optional
    );
    // Type definitions (@types/…) never reach the site, even when a package lists them as dependencies.
    for (const name of [
      ...Object.keys(pkg.dependencies ?? {}),
      ...peers,
    ].filter((name) => !name.startsWith("@types/"))) {
      const found = resolveFrom(real, name) ?? resolveFrom(root, name);
      if (found) visit(found, false);
    }
  };
  visit(root, true);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  for (const pattern of pkg.workspaces ?? []) {
    const parent = join(root, pattern.replace(/\/\*$/, ""));
    if (existsSync(parent))
      for (const d of readdirSync(parent))
        if (existsSync(join(parent, d, "package.json")))
          visit(join(parent, d), true);
  }
  return dirs;
}

export function licenseNotices({ include = [], extra = () => [] } = {}) {
  let base = "/";
  return {
    name: "license-notices",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== `${base}licenses.txt`) return next();
        const dirs = dependencyDirs(process.cwd());
        for (const name of include)
          dirs.add(join(process.cwd(), "node_modules", name));
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(noticesOf(dirs, extra()));
      });
    },
    generateBundle(_, bundle) {
      const dirs = new Set(
        include.map((name) => join(process.cwd(), "node_modules", name))
      );
      for (const chunk of Object.values(bundle))
        for (const id of chunk.type === "chunk"
          ? (chunk.moduleIds ?? Object.keys(chunk.modules))
          : []) {
          const dir = packageDir(id.replace(/^\0/, "").split("?")[0]);
          if (dir) dirs.add(dir);
        }
      this.emitFile({
        type: "asset",
        fileName: "licenses.txt",
        source: noticesOf(dirs, extra()),
      });
    },
  };
}
