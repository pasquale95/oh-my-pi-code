// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// @testing-library/jest-dom ships a bun.d.ts type-augmentation file
// (node_modules/@testing-library/jest-dom/types/bun.d.ts), but it isn't
// reachable through the package's own `exports` map under
// moduleResolution: bundler — no subpath exposes it. Declared locally
// instead, covering only the matchers this project's tier-2 tests actually
// use; extend as needed. The runtime matchers themselves are registered in
// test/happydom-preload.ts via expect.extend(), independent of this file.
declare module "bun:test" {
  interface Matchers<T> {
    toBeDisabled(): T;
    toHaveTextContent(text: string | RegExp): T;
  }
}
