// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import type { Disposable } from "../protocol/omp";

/**
 * Structured logger handed down to lower tiers.
 */
export interface LoggerPort extends Disposable {
  /**
   * Returns a logger scoped to the given name.
   *
   * @param name the child scope name
   * @returns a scoped logger
   */
  child(name: string): LoggerPort;
  /**
   * Logs at trace level.
   *
   * @param message the log message
   * @param args values interpolated into the message
   */
  trace(message: string, ...args: unknown[]): void;
  /**
   * Logs at debug level.
   *
   * @param message the log message
   * @param args values interpolated into the message
   */
  debug(message: string, ...args: unknown[]): void;
  /**
   * Logs at info level.
   *
   * @param message the log message
   * @param args values interpolated into the message
   */
  info(message: string, ...args: unknown[]): void;
  /**
   * Logs a warning.
   *
   * @param message the log message
   * @param args values interpolated into the message
   */
  warn(message: string, ...args: unknown[]): void;
  /**
   * Logs an error.
   *
   * @param message the log message
   * @param args values interpolated into the message
   */
  error(message: string, ...args: unknown[]): void;
}
