// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeLogger } from "../../test/fakes/logger";
import type { ContainerLaunchRequest } from "../ports/cli";
import type { LoggerPort } from "../ports/platform";
import type { ContainerMount } from "../protocol/container";
import { ContainerLaunchError } from "../protocol/errors";
import { ProcessContainerLauncherAdapter } from "./container-launcher";
import { buildMountArgs } from "./container-mounts";

const TOKEN = "s3cret-token";

// A fake runtime: records the argv and the environment of every subcommand under $DIR, answers
// `run` with the `run.out` text and exit code from `run.code`, and `create` with `create.out`.
// A `run.sleep` file makes `run` hang; a `create.sleep` file makes `create` take a moment. `rm`
// answers with the `rm.err` text and exit code from `rm.code`, and `ps` with `ps.out`, `ps.err` and `ps.code`.
// Without arguments it does nothing.
const FAKE_RUNTIME = (dir: string) => `#!/bin/sh
if [ $# = 0 ]; then exit; fi
DIR='${dir}'
printf '%s\\n' "$@" > "$DIR/argv.$1"
env > "$DIR/env.$1"
case "$1" in
  run)
    if [ -f "$DIR/run.sleep" ]; then exec sleep 30; fi
    cat "$DIR/run.out"
    cat "$DIR/run.err" >&2
    exit $(cat "$DIR/run.code" 2>/dev/null || echo 0)
    ;;
  create)
    if [ -f "$DIR/create.sleep" ]; then sleep 0.4; fi
    echo done > "$DIR/create.done"
    cat "$DIR/create.out"
    cat "$DIR/create.err" >&2
    exit $(cat "$DIR/create.code" 2>/dev/null || echo 0)
    ;;
  ps)
    printf '%s\n' "$@" > "$DIR/argv.ps"
    cat "$DIR/ps.out" 2>/dev/null
    cat "$DIR/ps.err" >&2 2>/dev/null
    exit $(cat "$DIR/ps.code" 2>/dev/null || echo 0)
    ;;
  rm)
    echo "$@" >> "$DIR/rm.log"
    cat "$DIR/rm.err" >&2 2>/dev/null
    exit $(cat "$DIR/rm.code" 2>/dev/null || echo 0)
    ;;
esac
`;

let dir: string;
let debug: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "omp-container-"));
  debug = [];
  writeFileSync(join(dir, "runtime.sh"), FAKE_RUNTIME(dir));
  chmodSync(join(dir, "runtime.sh"), 0o755);
  writeFileSync(join(dir, "run.out"), "omp/19.8.15\n");
  writeFileSync(join(dir, "create.out"), "cid123\n");
  // macOS can hold back a new executable for seconds on its first run, so take that run here.
  execFileSync(join(dir, "runtime.sh"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function launcher(platform: NodeJS.Platform = "linux"): ProcessContainerLauncherAdapter {
  const logger: LoggerPort = { ...fakeLogger(), debug: (message) => debug.push(message) };

  return new ProcessContainerLauncherAdapter(logger, platform);
}

function request(overrides: Partial<ContainerLaunchRequest> = {}): ContainerLaunchRequest {
  return {
    runtime: join(dir, "runtime.sh"),
    image: "omp:test",
    userMapping: "none",
    home: "/home/me",
    workingFolder: "/work/app",
    mounts: [],
    ompArgs: ["--mode", "rpc-ui", "--cwd", "/work/app"],
    signal: new AbortController().signal,
    conversationId: "conversation-1",
    ...overrides,
  };
}

function lines(name: string): string[] {
  return readFileSync(join(dir, name), "utf8").trimEnd().split("\n");
}

// Detached removals and a running fake runtime finish on their own clock, so poll for their files.
async function eventually(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) {
    await Bun.sleep(10);
  }
  expect(check()).toBe(true);
}

describe("version check", () => {
  test("runs the image with --version only, and reports the version in the spec", async () => {
    const launch = await launcher().launch(request());

    expect(lines("argv.run")).toEqual(["run", "--rm", "omp:test", "--version"]);
    expect(launch.spec.version).toBe("19.8.15");
  });

  test("creates a container for an older omp and reports its version", async () => {
    writeFileSync(join(dir, "run.out"), "omp/19.2.9\n");

    const launch = await launcher().launch(request());

    expect(launch.spec.version).toBe("19.2.9");
    expect(existsSync(join(dir, "argv.create"))).toBe(true);
  });

  test("a failing check carries the runtime's stderr and never creates", async () => {
    writeFileSync(join(dir, "run.code"), "125");
    writeFileSync(join(dir, "run.err"), "pull access denied\nrepository not found\n");

    const error = (await launcher()
      .launch(request())
      .catch((e: unknown) => e)) as ContainerLaunchError;

    expect(error).toBeInstanceOf(ContainerLaunchError);
    expect(error.stderrTail).toBe("pull access denied\nrepository not found");
    expect(existsSync(join(dir, "argv.create"))).toBe(false);
  });

  test("a missing runtime names the runtime setting", async () => {
    const error = (await launcher()
      .launch(request({ runtime: join(dir, "nope") }))
      .catch((e: unknown) => e)) as ContainerLaunchError;

    expect(error).toBeInstanceOf(ContainerLaunchError);
    expect(error.message).toContain("omp.container.runtime");
  });

  test("aborting kills the check and rejects with an AbortError", async () => {
    writeFileSync(join(dir, "run.sleep"), "");
    const controller = new AbortController();

    const pending = launcher().launch(request({ signal: controller.signal }));
    await eventually(() => existsSync(join(dir, "argv.run")));
    controller.abort();

    expect(await pending.catch((e: unknown) => e)).toHaveProperty("name", "AbortError");
    expect(existsSync(join(dir, "argv.create"))).toBe(false);
  });
});

describe("create", () => {
  test("builds the documented argv in order, starting with the mounts", async () => {
    const mounts: ContainerMount[] = [
      { containerPath: "/work/app", hostPath: "/work/app", flags: ["rw"], source: "automatic" },
      { containerPath: "/home/me/.omp", volume: "omp-container-state", flags: [], source: "state" },
    ];

    await launcher().launch(request({ mounts }));

    const argv = lines("argv.create");
    const mountArgs = buildMountArgs(mounts);
    expect(argv.slice(0, 2)).toEqual(["create", "--rm"]);
    expect(argv[2]).toBe("-i");
    expect(argv[3]).toBe("--name");
    expect(argv[4]).toMatch(/^omp-[0-9a-f]{16}$/);
    expect(argv.slice(5, 13)).toEqual([
      "--label",
      "omp.conversation=conversation-1",
      "-e",
      "HOME=/home/me",
      "-e",
      "NO_COLOR=1",
      "-e",
      "FORCE_COLOR=0",
    ]);
    const afterEnv = 13;
    expect(argv.slice(afterEnv, afterEnv + mountArgs.length)).toEqual([...mountArgs]);
    expect(argv.slice(afterEnv + mountArgs.length)).toEqual([
      "-w",
      "/work/app",
      "omp:test",
      "--mode",
      "rpc-ui",
      "--cwd",
      "/work/app",
    ]);
    expect(debug.join("\n")).toContain("create --rm -i --name");
    expect(debug.join("\n")).toMatch(/ -w \/work\/app omp:test$/);
  });

  test("the create log stops at the image, so omp's arguments are never logged", async () => {
    await launcher().launch(request({ ompArgs: ["--mode", "rpc-ui", "--api-key", "sk-secret"] }));

    expect(debug.join("\n")).not.toContain("sk-secret");
    expect(debug.join("\n")).not.toContain("--mode");
  });

  test("user mapping adds --user with the host ids", async () => {
    await launcher().launch(request({ userMapping: "user" }));

    expect(lines("argv.create")).toContain(`${process.getuid!()}:${process.getgid!()}`);
    expect(lines("argv.create")).toContain("--user");
  });

  test("keep-id adds --userns=keep-id; none adds neither", async () => {
    await launcher().launch(request({ userMapping: "keep-id" }));
    expect(lines("argv.create")).toContain("--userns=keep-id");

    await launcher().launch(request({ userMapping: "none" }));
    expect(lines("argv.create")).not.toContain("--userns=keep-id");
    expect(lines("argv.create")).not.toContain("--user");
  });

  test("no broker adds no network or broker variables", async () => {
    await launcher().launch(request());

    const argv = lines("argv.create").join("\n");
    expect(argv).not.toContain("OMP_AUTH_BROKER");
    expect(argv).not.toContain("--network");
  });

  test("broker on macOS reaches the host by name, with the token only in the environment", async () => {
    await launcher("darwin").launch(request({ broker: { port: 4242, token: TOKEN } }));

    const argv = lines("argv.create");
    expect(argv).toContain("OMP_AUTH_BROKER_URL=http://host.docker.internal:4242");
    expect(argv).toContain("OMP_AUTH_BROKER_TOKEN");
    expect(argv).not.toContain("--network");
    expect(argv.join("\n")).not.toContain(TOKEN);
    expect(lines("env.create")).toContain(`OMP_AUTH_BROKER_TOKEN=${TOKEN}`);
    expect(debug.join("\n")).not.toContain(TOKEN);
  });

  test("broker on Linux uses the host network and loopback", async () => {
    await launcher("linux").launch(request({ broker: { port: 4242, token: TOKEN } }));

    const argv = lines("argv.create");
    expect(argv.slice(argv.indexOf("--network"), argv.indexOf("--network") + 2)).toEqual([
      "--network",
      "host",
    ]);
    expect(argv).toContain("OMP_AUTH_BROKER_URL=http://127.0.0.1:4242");
    expect(argv.join("\n")).not.toContain(TOKEN);
    expect(lines("env.create")).toContain(`OMP_AUTH_BROKER_TOKEN=${TOKEN}`);
  });

  test("without a broker the token variable is not set for create", async () => {
    await launcher().launch(request());

    expect(lines("env.create").join("\n")).not.toContain("OMP_AUTH_BROKER_TOKEN");
  });

  test("returns the start invocation with the container id", async () => {
    const launch = await launcher().launch(request());

    expect(launch.spec).toEqual({
      command: join(dir, "runtime.sh"),
      args: ["start", "-ai", "cid123"],
      cwd: "/work/app",
      env: {},
      version: "19.8.15",
    });
  });

  test("takes the id from the last stdout line", async () => {
    writeFileSync(join(dir, "create.out"), "warning: something\ncid456\n");

    const launch = await launcher().launch(request());

    expect(launch.spec.args).toEqual(["start", "-ai", "cid456"]);
  });

  test("a failing create rejects with the stderr tail", async () => {
    writeFileSync(join(dir, "create.out"), "");
    writeFileSync(join(dir, "create.code"), "1");
    writeFileSync(join(dir, "create.err"), "Cannot connect to the daemon\n");

    const error = (await launcher()
      .launch(request())
      .catch((e: unknown) => e)) as ContainerLaunchError;

    expect(error).toBeInstanceOf(ContainerLaunchError);
    expect(error.stderrTail).toBe("Cannot connect to the daemon");
  });
});

describe("conversation label", () => {
  test("create labels the container with the tab's conversation", async () => {
    await launcher().launch(request({ conversationId: "conv-1" }));

    const args = lines("argv.create");
    expect(args[args.indexOf("--label") + 1]).toBe("omp.conversation=conv-1");
  });

  test("listing asks for every container of the conversation, stopped ones included", async () => {
    writeFileSync(join(dir, "ps.out"), "abc\ndef\n");

    const ids = await launcher().listConversationContainers(
      join(dir, "runtime.sh"),
      "conv-1",
      new AbortController().signal,
    );

    expect(ids).toEqual(["abc", "def"]);
    expect(lines("argv.ps")).toEqual([
      "ps",
      "--all",
      "-q",
      "--filter",
      "label=omp.conversation=conv-1",
    ]);
  });

  test("listing rejects with the runtime's error output when ps fails", async () => {
    writeFileSync(join(dir, "ps.code"), "1");
    writeFileSync(join(dir, "ps.err"), "Error: cannot connect\n");

    const error = await launcher()
      .listConversationContainers(join(dir, "runtime.sh"), "conv-1", new AbortController().signal)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ContainerLaunchError);
    expect((error as ContainerLaunchError).stderrTail).toBe("Error: cannot connect");
  });
});

describe("cleanup", () => {
  test("remove() runs rm -f on the container id and resolves once it succeeds", async () => {
    const launch = await launcher().launch(request());

    await launch.remove();

    expect(lines("rm.log")).toEqual(["rm -f cid123"]);
  });

  test("remove() waits for the attached client to exit before rm -f", async () => {
    // Arrange: a client process still running.
    const launch = await launcher().launch(request());
    const client = spawn("sleep", ["0.5"]);
    let clientExited = false;
    client.once("exit", () => {
      clientExited = true;
    });

    // Act
    await launch.remove(client.pid);

    // Assert
    expect(clientExited).toBe(true);
    expect(lines("rm.log")).toEqual(["rm -f cid123"]);
  });

  test("remove() counts a container that is already gone as removed", async () => {
    const launch = await launcher().launch(request());
    writeFileSync(join(dir, "rm.code"), "1");
    writeFileSync(join(dir, "rm.err"), "Error: No such container: cid123\n");

    await launch.remove();

    expect(lines("rm.log")).toEqual(["rm -f cid123"]);
  });

  test("remove() rejects with the runtime's error output when rm fails", async () => {
    const launch = await launcher().launch(request());
    writeFileSync(join(dir, "rm.code"), "1");
    writeFileSync(join(dir, "rm.err"), "Error: container is busy\n");

    const error = await launch.remove().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ContainerLaunchError);
    expect((error as ContainerLaunchError).stderrTail).toBe("Error: container is busy");
  });

  test("aborting during create rejects at once, then removes the container by name after create exits", async () => {
    writeFileSync(join(dir, "create.sleep"), "");
    const controller = new AbortController();

    const pending = launcher().launch(request({ signal: controller.signal }));
    await eventually(() => existsSync(join(dir, "argv.create")));
    controller.abort();

    expect(await pending.catch((e: unknown) => e)).toHaveProperty("name", "AbortError");
    expect(existsSync(join(dir, "create.done"))).toBe(false);
    await eventually(() => existsSync(join(dir, "rm.log")));
    expect(existsSync(join(dir, "create.done"))).toBe(true);
    expect(lines("rm.log")).toEqual([`rm -f ${lines("argv.create")[4]}`]);
  });
});
