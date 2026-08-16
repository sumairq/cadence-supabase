import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Design handoff: reference prototypes, not source. image-slot.js is
    // explicitly prototype-only ("Do not ship it"), and the .dc.html files are
    // a design-tool format meant to be read, not compiled.
    "design_handoff_cadence_header/**",
  ]),
]);

export default eslintConfig;
