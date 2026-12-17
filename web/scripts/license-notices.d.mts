import type { Plugin } from "vite";

/** Writes licenses.txt (the npm packages in the bundle and their licences) next to index.html. */
export function licenseNotices(options?: {
  include?: string[];
  extra?: () => string[];
}): Plugin;
