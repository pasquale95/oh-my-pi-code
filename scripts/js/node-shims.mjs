// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Node replacements that esbuild injects into the extension bundle for Bun globals in omp code.

export { stripVTControlCharacters } from "node:util";
