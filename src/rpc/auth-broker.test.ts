// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import type { CliLocatorPort, CliSpec } from "../ports/cli";
import type { LoggerPort } from "../ports/platform";
import { AuthBrokerError } from "../protocol/errors";
import { HostAuthBrokerAdapter } from "./auth-broker";

// A fake omp: `serve` logs the listening line at info level and idles, `token` prints "bad" until
// call number GOOD_FROM and "good" afterwards.
const FAKE_OMP = `#!/bin/sh
shift
echo "$@" > "$DIR/serve-args.$2"
case "$2" in
  serve)
    echo $$ >> "$DIR/pids"
    if [ "$MODE" = die ]; then echo boom >&2; exit 3; fi
    if [ "$MODE" = huge ]; then head -c 2000000 /dev/zero | tr '\\0' a; echo; exec sleep 30; fi
    if [ "$MODE" = silent ]; then echo "still starting" >&2; exec sleep 30; fi
    if [ "$MODE" = nested ]; then sleep 30 & echo $! > "$DIR/child"; fi
    if [ "$OMP_LOG_LEVEL" = info ]; then
      echo "{\\"level\\":\\"info\\",\\"message\\":\\"auth-broker listening\\",\\"url\\":\\"http://127.0.0.1:$PORT\\"}"
    fi
    if [ "$MODE" = nested ]; then wait; fi
    exec sleep 30
    ;;
  token)
    if [ -n "$TOKEN_DELAY" ]; then sleep "$TOKEN_DELAY"; fi
    n=$(cat "$DIR/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$DIR/n"
    if [ $n -ge $GOOD_FROM ]; then echo good; else echo bad; fi
    ;;
esac
`;

let dir: string;
let server: ReturnType<typeof Bun.serve>;
let requests: Array<{ path: string; auth: string | null }>;
let adapter: HostAuthBrokerAdapter | undefined;
let logs: string[];

function adapterFor(
  env: Record<string, string>,
  locate: (spec: CliSpec) => Promise<CliSpec> = async (spec) => spec,
  listeningTimeoutMs?: number,
): HostAuthBrokerAdapter {
  const spec: CliSpec = {
    command: join(dir, "fake-omp.sh"),
    args: ["entry.js"],
    cwd: dir,
    env: { DIR: dir, PORT: String(server.port), GOOD_FROM: "1", ...env },
    version: "19.4.11",
  };
  const locator: CliLocatorPort = { locate: async () => locate(spec) };
  const logger: LoggerPort = {
    ...fakeLogger(),
    info: (message) => logs.push(message),
    warn: (message) => logs.push(message),
    debug: (message) => logs.push(message),
  };
  adapter = new HostAuthBrokerAdapter(locator, () => "", logger, listeningTimeoutMs);

  return adapter;
}

function starts(): number {
  const file = join(dir, "pids");

  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").length : 0;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  const begin = Date.now();
  while (!predicate()) {
    if (Date.now() - begin > 3000) {
      throw new Error("waitUntil timed out");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "omp-broker-"));
  writeFileSync(join(dir, "fake-omp.sh"), FAKE_OMP);
  chmodSync(join(dir, "fake-omp.sh"), 0o755);
  requests = [];
  logs = [];
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const auth = request.headers.get("authorization");
      requests.push({ path: new URL(request.url).pathname, auth });

      return auth === "Bearer good"
        ? Response.json({ clients: [] })
        : new Response(null, { status: 401 });
    },
  });
});

afterEach(async () => {
  adapter?.dispose();
  adapter = undefined;
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

describe("HostAuthBrokerAdapter", () => {
  test("reads the port, verifies the token and passes the broker arguments", async () => {
    const endpoint = await adapterFor({}).connect();

    expect(endpoint).toEqual({ port: Number(server.port), token: "good" });
    expect(requests).toEqual([{ path: "/v1/usage/clients", auth: "Bearer good" }]);
    expect(readFileSync(join(dir, "serve-args.serve"), "utf8").trim()).toBe(
      "auth-broker serve --bind 127.0.0.1:0",
    );
    expect(readFileSync(join(dir, "serve-args.token"), "utf8").trim()).toBe("auth-broker token");
  });

  test("logs the port and never the token", async () => {
    await adapterFor({}).connect();

    expect(logs.join("\n")).toContain(String(server.port));
    expect(logs.join("\n")).not.toContain("good");
  });

  test("restarts the broker once after a 401 and reads the token again", async () => {
    const endpoint = await adapterFor({ GOOD_FROM: "2" }).connect();

    expect(endpoint.token).toBe("good");
    expect(starts()).toBe(2);
  });

  test("fails after the second 401", async () => {
    const failure = await adapterFor({ GOOD_FROM: "99" })
      .connect()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthBrokerError);
    expect(starts()).toBe(2);
  });

  test("an exit before the listening line fails with the stderr tail", async () => {
    const failure = await adapterFor({ MODE: "die" })
      .connect()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthBrokerError);
    expect((failure as AuthBrokerError).stderrTail).toContain("boom");
  });

  test("an output line over the frame limit fails with a localized message", async () => {
    const failure = await adapterFor({ MODE: "huge" })
      .connect()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthBrokerError);
    expect((failure as AuthBrokerError).message).toContain(
      "Reading the auth broker output failed:",
    );
  });

  test("a spawn failure fails with a localized message", async () => {
    const failure = await adapterFor({}, async (spec) => ({ ...spec, cwd: join(dir, "missing") }))
      .connect()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthBrokerError);
    expect((failure as AuthBrokerError).message).toContain("Starting the auth broker failed:");
  });

  test("the broker logs at info level even when the environment asks for less", async () => {
    const endpoint = await adapterFor({ OMP_LOG_LEVEL: "warn" }).connect();

    expect(endpoint.port).toBe(Number(server.port));
  });

  test("a broker that never prints the listening line is stopped and fails with the stderr tail", async () => {
    const broker = adapterFor({ MODE: "silent" }, undefined, 300);

    const failure = await broker.connect().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AuthBrokerError);
    expect((failure as AuthBrokerError).message).toContain("did not start listening");
    expect((failure as AuthBrokerError).stderrTail).toContain("still starting");
    const pid = Number(readFileSync(join(dir, "pids"), "utf8").trim());
    await waitUntil(() => !alive(pid));
  });

  test("concurrent calls share one start and later calls reuse the broker", async () => {
    const broker = adapterFor({});
    const [first, second] = await Promise.all([broker.connect(), broker.connect()]);
    const third = await broker.connect();

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(starts()).toBe(1);
  });

  test("a broker that exited is started again", async () => {
    const broker = adapterFor({});
    await broker.connect();
    const pid = Number(readFileSync(join(dir, "pids"), "utf8").trim());
    process.kill(pid);
    await waitUntil(() => starts() === 1 && !alive(pid));
    // The exit handler runs after the pipes drain.
    await waitUntil(() => logs.some((line) => line.includes("exited")));

    await broker.connect();

    expect(starts()).toBe(2);
  });

  test("dispose stops the broker process", async () => {
    const broker = adapterFor({});
    await broker.connect();
    const pid = Number(readFileSync(join(dir, "pids"), "utf8").trim());
    expect(alive(pid)).toBe(true);

    broker.dispose();

    await waitUntil(() => !alive(pid));
  });

  test("dispose while the locator is pending starts no broker", async () => {
    const located = Promise.withResolvers<void>();
    const broker = adapterFor({}, async (spec) => {
      await located.promise;

      return spec;
    });
    const pending = broker.connect().catch((error: unknown) => error);

    broker.dispose();
    located.resolve();

    expect(await pending).toBeInstanceOf(AuthBrokerError);
    expect(starts()).toBe(0);
    expect(await broker.connect().catch((error: unknown) => error)).toBeInstanceOf(AuthBrokerError);
    expect(starts()).toBe(0);
  });

  test("dispose while the token is read stops the broker and fails the start", async () => {
    const broker = adapterFor({ TOKEN_DELAY: "0.3" });
    const pending = broker.connect().catch((error: unknown) => error);
    await waitUntil(() => starts() === 1);
    const pid = Number(readFileSync(join(dir, "pids"), "utf8").trim());

    broker.dispose();

    expect(await pending).toBeInstanceOf(AuthBrokerError);
    await waitUntil(() => !alive(pid));
    expect(starts()).toBe(1);
  });

  test("dispose also stops what a launcher script started", async () => {
    // The launcher stays alive as the parent of the real broker, like a shell wrapper around omp.
    const broker = adapterFor({ MODE: "nested" });
    await broker.connect();
    const launcher = Number(readFileSync(join(dir, "pids"), "utf8").trim());
    const child = Number(readFileSync(join(dir, "child"), "utf8").trim());
    expect(alive(child)).toBe(true);

    broker.dispose();

    await waitUntil(() => !alive(launcher) && !alive(child));
  });
});
