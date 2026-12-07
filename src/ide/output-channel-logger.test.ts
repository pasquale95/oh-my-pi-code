// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { expect, test } from "bun:test";
import { OutputChannelLoggerAdapter } from "./output-channel-logger";

test("child loggers retain the full component prefix", () => {
  // Capture entries as an output channel would present them to the user.
  const entries: string[] = [];
  const env = {
    window: {
      createOutputChannel: (name: string) => ({
        name,
        info: (message: string) => entries.push(message),
        dispose() {},
      }),
    },
  };
  const logger = new OutputChannelLoggerAdapter(env as never, "Oh My Pi Code");
  logger.info("ready");
  logger.child("rpc").child("transport").info("connected");
  expect(entries).toEqual(["ready", "[rpc:transport] connected"]);
});

test("disposing the logger closes its output channel", () => {
  // Represent channel disposal as an externally visible closed state.
  let closed = false;
  const logger = new OutputChannelLoggerAdapter(
    {
      window: {
        createOutputChannel: (name: string) => ({
          name,
          dispose: () => {
            closed = true;
          },
        }),
      },
    } as never,
    "Oh My Pi Code",
  );
  logger.dispose();
  expect(closed).toBe(true);
});
