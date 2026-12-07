// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import jsdoc from "eslint-plugin-jsdoc";
import tseslint from "typescript-eslint";

export default [
  // Build output, fixtures and hand-opened samples are not source.
  { ignores: ["dist/**", "test/**", "testworkspace/**", "**/*.d.ts", "**/*.d.mts"] },
  {
    files: ["src/**/*.{ts,tsx}", "scripts/**/*.mjs", "*.mjs"],
    // Tests document themselves through their names.
    ignores: ["**/*.test.ts", "**/*.test.tsx"],
    languageOptions: { parser: tseslint.parser },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { jsdoc },
    rules: {
      // Every function, class and method carries a doc comment.
      "jsdoc/require-jsdoc": [
        "error",
        {
          publicOnly: false,
          require: { FunctionDeclaration: true, ClassDeclaration: true, MethodDefinition: true },
        },
      ],
      // Document each parameter, but not each field of a destructured one.
      "jsdoc/require-param": ["error", { checkDestructured: false }],
      "jsdoc/require-returns": "error",
    },
  },
  // Type-aware rules need the TypeScript project, which only covers src.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.ts", "**/*.test.tsx"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      // Promise-returning functions are declared async so failures always surface as rejections.
      "@typescript-eslint/promise-function-async": "error",
      // Node 20 remote extension hosts lack it.
      "no-restricted-properties": [
        "error",
        {
          object: "Promise",
          property: "withResolvers",
          message: "Not available on Node 20 remote extension hosts; use new Promise",
        },
      ],
    },
  },
];
