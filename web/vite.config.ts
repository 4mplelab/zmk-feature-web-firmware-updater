import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { licenseNotices } from "./scripts/license-notices.mjs";

// https://vite.dev/config/
export default defineConfig({
  // The fallback base only matters for local dev/preview; CI sets VITE_BASE
  // to /<repo>/. scripts/init_module.py rewrites this "zmk-feature-web-firmware-updater"
  // token (like every other bare repo-name reference) to the real repo name.
  base: process.env.VITE_BASE ?? "/zmk-feature-web-firmware-updater/",
  // licenses.txt: the npm packages in the bundle and their licences (linked from the page's footer).
  plugins: [react(), licenseNotices()],
});
