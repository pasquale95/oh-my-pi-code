// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { LoggerPort } from "../../src/ports/platform";

// A logger that records warnings so a test can assert on them.
export interface RecordingLogger extends LoggerPort {
  // Warnings received through this logger and its children.
  readonly warnings: string[];
}

/**
 * Creates a silent logger that collects warnings into a shared list.
 *
 * @returns the recording logger; every child shares the same warnings list
 */
export function fakeLogger(): RecordingLogger {
  // Keep one list for the logger and every child it creates.
  const warnings: string[] = [];
  const noop = () => {};
  const logger: RecordingLogger = {
    warnings,
    child: () => logger,
    trace: noop,
    debug: noop,
    info: noop,
    warn: (message) => warnings.push(message),
    error: noop,
    dispose: noop,
  };

  return logger;
}
