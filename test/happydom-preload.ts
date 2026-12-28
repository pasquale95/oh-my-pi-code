// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Loaded via `bun test --preload` for tier-2 (component) tests only — see
// package.json's test:component script. This runs before Bun resolves any
// test file's module graph, which is what makes it immune to the CJS/ESM
// interop ordering problem a same-file `import "./dom-test-setup"` hit:
// @testing-library/react is CJS and requires @testing-library/dom, whose
// `screen` singleton is captured eagerly at require-time
// (@testing-library/dom/dist/screen.js:48, `typeof document !== 'undefined'`)
// — if that require happens even once before this file's effects are
// visible, `screen` is permanently broken for the rest of the process.
// Preloading sidesteps the question of import ordering entirely, PROVIDED
// register() runs before any other import that might transitively require
// @testing-library/dom — including this file's own imports, which is why
// the jest-dom matchers are loaded dynamically below rather than as a
// static top-level import (a static import would be hoisted and evaluated
// before this line, reintroducing the exact bug this file exists to avoid).
GlobalRegistrator.register();

// Browsers report a selection change in a later task. happy-dom reports it inside the call that
// makes it, which the message box's editor rejects as an update within an update. Tests select
// through the editor itself, so the report is dropped.
const dispatchDocumentEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (event) =>
  event.type === "selectionchange" || dispatchDocumentEvent(event);

// The package's main entry (`@testing-library/jest-dom`) calls a bare,
// unimported `expect.extend(...)` assuming a Jest-style global `expect` —
// bun:test does not install one. The `/matchers` entry point exports the
// raw matcher functions with no such assumption, so they're registered
// explicitly against bun:test's own `expect` instead.
const { expect, afterEach } = await import("bun:test");
const matchers = await import("@testing-library/jest-dom/matchers");
expect.extend(
  matchers as Record<string, (...args: unknown[]) => { pass: boolean; message: () => string }>,
);

// @testing-library/react's own auto-cleanup only registers when it sees a
// global `afterEach` (checked at its own import time, same eager-capture
// pattern as `screen`) — bun:test doesn't install one, so every render()
// left its output in document.body across tests within a file, and
// getByRole started matching leftover elements from prior tests. Explicit
// cleanup after every test, registered once here, fixes every *.test.tsx
// file rather than requiring each to import cleanup itself.
const { cleanup } = await import("@testing-library/react");
afterEach(() => cleanup());
