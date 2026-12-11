import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = resolve(projectRoot, "dist");
const publicFiles = [
  "_redirects",
  "admin.html",
  "aetheria-lobby-screenshot.jpg",
  "aetheria_celestial_fortune_slots.html",
  "index.html",
  "og-aetheria.png",
  "og-funplay.png",
  "supabase-client-config.js",
  "theme.css",
];

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });
mkdirSync(resolve(outputDirectory, "components"), { recursive: true });

for (const file of publicFiles) {
  copyFileSync(resolve(projectRoot, file), resolve(outputDirectory, file));
}

copyFileSync(
  resolve(projectRoot, "components/big-win-celebration.css"),
  resolve(outputDirectory, "components/big-win-celebration.css"),
);
copyFileSync(
  resolve(projectRoot, "components/big-win-celebration.js"),
  resolve(outputDirectory, "components/big-win-celebration.js"),
);

copyFileSync(
  resolve(projectRoot, "supabase/functions/_shared/coin-pricing.mjs"),
  resolve(outputDirectory, "coin-pricing.mjs"),
);
