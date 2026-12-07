// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionDeletionError } from "../protocol/errors";
import { SessionRegistry, parseSessionHeader, readSessionHeader } from "./session-registry";

describe("parseSessionHeader", () => {
  test("parses a session header with no title slot", () => {
    const lines = [
      '{"type":"session","version":3,"id":"abc123","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/x"}',
    ];
    expect(parseSessionHeader(lines)).toEqual({
      sessionId: "abc123",
      cwd: "/x",
      title: undefined,
      startedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  test("parses a title slot followed by the session header, preferring the slot's title", () => {
    const lines = [
      '{"type":"title","v":1,"title":"My session"}',
      '{"type":"session","version":3,"id":"abc123","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/x","title":"stale title"}',
    ];
    expect(parseSessionHeader(lines)).toEqual({
      sessionId: "abc123",
      cwd: "/x",
      title: "My session",
      startedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  test("falls back to the session header's own title when there is no title slot", () => {
    const lines = [
      '{"type":"session","version":3,"id":"abc123","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/x","title":"Add feature"}',
    ];
    expect(parseSessionHeader(lines)?.title).toBe("Add feature");
  });

  test("skips a malformed first line and still finds the session header on the second", () => {
    const lines = ["not json at all", '{"type":"session","id":"abc123"}'];
    expect(parseSessionHeader(lines)?.sessionId).toBe("abc123");
  });

  test("returns undefined when neither line is a session header", () => {
    expect(
      parseSessionHeader(['{"type":"title","title":"x"}', '{"type":"model_change","id":"y"}']),
    ).toBeUndefined();
  });

  test("returns undefined for an empty input", () => {
    expect(parseSessionHeader([])).toBeUndefined();
  });
});

describe("readSessionHeader", () => {
  test("reads the selected session header without parsing its transcript", async () => {
    // Keep the header valid while the transcript contains an incomplete write.
    const dir = mkdtempSync(join(tmpdir(), "omp-session-header-test-"));
    const path = join(dir, "selected.jsonl");
    try {
      writeFileSync(
        path,
        '{"type":"title","title":"Selected"}\n{"type":"session","id":"selected","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/x"}\n{"type":"message"',
      );

      // Restoration needs the session identity, not a complete final message.
      expect(await readSessionHeader(path)).toEqual({
        sessionId: "selected",
        cwd: "/x",
        title: "Selected",
        startedAt: "2026-01-01T00:00:00.000Z",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.each(["missing", "empty", "corrupt", "directory"])(
    "rejects a %s saved session",
    async (kind) => {
      // A stale bookmark must not make CLI startup fail.
      const dir = mkdtempSync(join(tmpdir(), "omp-session-header-test-"));
      const path = kind === "directory" ? dir : join(dir, "selected.jsonl");
      try {
        if (kind === "empty" || kind === "corrupt") {
          writeFileSync(path, kind === "empty" ? "" : "not json\n");
        }

        // An unusable saved session is reported as absent.
        expect(await readSessionHeader(path)).toBeUndefined();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("SessionRegistry", () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function tmpSessionDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "omp-session-registry-test-"));
    dirs.push(dir);

    return dir;
  }

  // A conversation record, so an untitled sibling is not hidden as empty.
  const MESSAGE = '{"type":"message","id":"m1","message":{"role":"user","content":"hi"}}\n';

  test("lists sibling .jsonl files, parsing each header", async () => {
    const dir = tmpSessionDir();
    writeFileSync(
      join(dir, "a.jsonl"),
      '{"type":"title","title":"First"}\n{"type":"session","id":"s1","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/x"}\n',
    );
    writeFileSync(
      join(dir, "b.jsonl"),
      '{"type":"session","id":"s2","timestamp":"2026-01-02T00:00:00.000Z","cwd":"/x","title":"Second"}\n',
    );

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "a.jsonl"));

    expect(summaries).toHaveLength(2);
    expect(summaries.find((s) => s.sessionId === "s1")).toMatchObject({ title: "First" });
    expect(summaries.find((s) => s.sessionId === "s2")).toMatchObject({ title: "Second" });
  });

  test("sorts by modification time, not creation time", async () => {
    const dir = tmpSessionDir();
    const createdEarlier = join(dir, "old.jsonl");
    const createdLater = join(dir, "new.jsonl");
    writeFileSync(
      createdEarlier,
      '{"type":"session","id":"old","timestamp":"2026-01-01T00:00:00.000Z"}\n',
    );
    writeFileSync(
      createdLater,
      '{"type":"session","id":"new","timestamp":"2026-01-03T00:00:00.000Z"}\n' + MESSAGE,
    );

    // The older session was resumed and written last.
    utimesSync(
      createdLater,
      new Date("2026-01-04T00:00:00.000Z"),
      new Date("2026-01-04T00:00:00.000Z"),
    );
    utimesSync(
      createdEarlier,
      new Date("2026-01-05T00:00:00.000Z"),
      new Date("2026-01-05T00:00:00.000Z"),
    );

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "old.jsonl"));

    expect(summaries.map((s) => s.sessionId)).toEqual(["old", "new"]);
    expect(summaries[0]?.modifiedAt).toBe("2026-01-05T00:00:00.000Z");
  });

  test("places the active session before newer sessions without changing their order", async () => {
    const dir = tmpSessionDir();
    const current = join(dir, "current.jsonl");
    const newer = join(dir, "newer.jsonl");
    const newest = join(dir, "newest.jsonl");
    for (const path of [current, newer, newest]) {
      writeFileSync(path, `{"type":"session","id":"${path}"}\n${MESSAGE}`);
    }
    utimesSync(current, new Date("2026-01-01"), new Date("2026-01-01"));
    utimesSync(newer, new Date("2026-01-02"), new Date("2026-01-02"));
    utimesSync(newest, new Date("2026-01-03"), new Date("2026-01-03"));

    // The active file remains first even when other sessions have newer writes.
    const summaries = await new SessionRegistry().list(current);
    expect(summaries.map((session) => session.path)).toEqual([current, newest, newer]);
  });

  test("reorders when a resumed session is written again", async () => {
    const dir = tmpSessionDir();
    const first = join(dir, "first.jsonl");
    const second = join(dir, "second.jsonl");
    writeFileSync(
      first,
      '{"type":"session","id":"first","timestamp":"2026-01-01T00:00:00.000Z"}\n' + MESSAGE,
    );
    writeFileSync(
      second,
      '{"type":"session","id":"second","timestamp":"2026-01-02T00:00:00.000Z"}\n' + MESSAGE,
    );
    utimesSync(first, new Date("2026-01-01T00:00:00.000Z"), new Date("2026-01-01T00:00:00.000Z"));
    utimesSync(second, new Date("2026-01-02T00:00:00.000Z"), new Date("2026-01-02T00:00:00.000Z"));

    const registry = new SessionRegistry();
    expect((await registry.list(join(dir, "missing.jsonl"))).map((s) => s.sessionId)).toEqual([
      "second",
      "first",
    ]);

    // Activity on the older session makes it the most recent one.
    utimesSync(first, new Date("2026-01-03T00:00:00.000Z"), new Date("2026-01-03T00:00:00.000Z"));
    expect((await registry.list(join(dir, "missing.jsonl"))).map((s) => s.sessionId)).toEqual([
      "first",
      "second",
    ]);
  });

  test("breaks a modification tie by creation time, then path", async () => {
    const dir = tmpSessionDir();
    const same = new Date("2026-01-05T00:00:00.000Z");
    const paths = {
      older: join(dir, "a-older.jsonl"),
      newer: join(dir, "b-newer.jsonl"),
    };
    writeFileSync(
      paths.older,
      '{"type":"session","id":"older","timestamp":"2026-01-01T00:00:00.000Z"}\n' + MESSAGE,
    );
    writeFileSync(
      paths.newer,
      '{"type":"session","id":"newer","timestamp":"2026-01-02T00:00:00.000Z"}\n' + MESSAGE,
    );
    utimesSync(paths.older, same, same);
    utimesSync(paths.newer, same, same);

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "missing.jsonl"));

    expect(summaries.map((s) => s.sessionId)).toEqual(["newer", "older"]);
  });

  test("orders a header without a start time by its modification time", async () => {
    const dir = tmpSessionDir();
    const timestamped = join(dir, "timestamped.jsonl");
    const bare = join(dir, "bare.jsonl");
    writeFileSync(
      timestamped,
      '{"type":"session","id":"timestamped","timestamp":"2026-01-03T00:00:00.000Z"}\n' + MESSAGE,
    );
    writeFileSync(bare, `{"type":"session","id":"bare"}\n${MESSAGE}`);
    utimesSync(
      timestamped,
      new Date("2026-01-04T00:00:00.000Z"),
      new Date("2026-01-04T00:00:00.000Z"),
    );
    utimesSync(bare, new Date("2026-01-05T00:00:00.000Z"), new Date("2026-01-05T00:00:00.000Z"));

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "missing.jsonl"));

    expect(summaries.map((s) => s.sessionId)).toEqual(["bare", "timestamped"]);
    expect(summaries[0]?.modifiedAt).toBe("2026-01-05T00:00:00.000Z");
  });

  test("ignores non-.jsonl files in the same directory", async () => {
    const dir = tmpSessionDir();
    writeFileSync(
      join(dir, "a.jsonl"),
      '{"type":"session","id":"s1","timestamp":"2026-01-01T00:00:00.000Z"}\n',
    );
    writeFileSync(join(dir, "notes.txt"), "irrelevant");

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "a.jsonl"));

    expect(summaries).toHaveLength(1);
  });

  test("omits a file whose header fails to parse rather than showing a placeholder", async () => {
    const dir = tmpSessionDir();
    writeFileSync(
      join(dir, "good.jsonl"),
      '{"type":"session","id":"s1","timestamp":"2026-01-01T00:00:00.000Z"}\n',
    );
    writeFileSync(join(dir, "corrupt.jsonl"), "not json\nnot json either\n");

    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "good.jsonl"));

    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.sessionId).toBe("s1");
  });

  test("hides other sessions with neither a title nor a message", async () => {
    const dir = tmpSessionDir();
    const header = (id: string) => `{"type":"session","id":"${id}"}\n`;
    const state = '{"type":"thinking_level_change","id":"t1","thinkingLevel":"high"}\n';
    writeFileSync(join(dir, "current.jsonl"), `{"type":"title","title":""}\n${header("current")}`);
    writeFileSync(
      join(dir, "empty.jsonl"),
      `{"type":"title","title":"  "}\n${header("empty")}${state}`,
    );
    writeFileSync(
      join(dir, "titled.jsonl"),
      `{"type":"title","title":"Plan"}\n${header("titled")}`,
    );
    writeFileSync(join(dir, "chatted.jsonl"), `${header("chatted")}${state}${MESSAGE}`);

    // The active session stays even when empty; only empty siblings disappear.
    const summaries = await new SessionRegistry().list(join(dir, "current.jsonl"));
    expect(summaries.map((s) => s.sessionId).sort()).toEqual(["chatted", "current", "titled"]);
  });

  test("previews the first text line of the first user message", async () => {
    const dir = tmpSessionDir();
    const header = (id: string) =>
      `{"type":"title","title":"T"}\n{"type":"session","id":"${id}"}\n`;
    const message = (role: string, content: unknown) =>
      `${JSON.stringify({ type: "message", message: { role, content } })}\n`;
    writeFileSync(
      join(dir, "parts.jsonl"),
      header("parts") +
        message("assistant", "Hello from the agent") +
        message("user", [{ type: "image", data: "x" }]) +
        message("user", [{ type: "text", text: "\n  Fix the bug  \nmore detail" }]),
    );
    writeFileSync(join(dir, "silent.jsonl"), header("silent"));

    // Agent text and image-only prompts are skipped; a session without a user line has no preview.
    const summaries = await new SessionRegistry().list(join(dir, "parts.jsonl"));
    expect(summaries.find((s) => s.sessionId === "parts")?.firstMessage).toBe("Fix the bug");
    expect(summaries.find((s) => s.sessionId === "silent")?.firstMessage).toBeUndefined();
  });

  test("returns an empty list when the directory has no session files", async () => {
    const dir = tmpSessionDir();
    const registry = new SessionRegistry();
    const summaries = await registry.list(join(dir, "nonexistent.jsonl"));
    expect(summaries).toEqual([]);
  });

  test("remove deletes a session with its artifacts and backups and nothing else", async () => {
    const dir = tmpSessionDir();
    const write = (name: string) => {
      writeFileSync(join(dir, name), `{"type":"session","id":"${name}"}\n`);
      return join(dir, name);
    };
    const current = write("current.jsonl");
    const doomed = write("doomed.jsonl");
    const neighbour = write("doomed-2.jsonl");
    mkdirSync(join(dir, "doomed"));
    writeFileSync(join(dir, "doomed", "artifact.txt"), "x");
    writeFileSync(join(dir, "doomed.jsonl.1.bak"), "x");
    writeFileSync(join(dir, "doomed-2.jsonl.1.bak"), "x");

    await new SessionRegistry().remove(doomed, current);

    // omp's layout: the transcript, the folder named after it, and its own backups go.
    expect([doomed, join(dir, "doomed"), join(dir, "doomed.jsonl.1.bak")].some(existsSync)).toBe(
      false,
    );
    expect([current, neighbour, join(dir, "doomed-2.jsonl.1.bak")].every(existsSync)).toBe(true);
  });

  test("remove keeps the transcript when its artifacts cannot be removed", async () => {
    const dir = tmpSessionDir();
    const current = join(dir, "current.jsonl");
    const doomed = join(dir, "doomed.jsonl");
    writeFileSync(current, '{"type":"session","id":"current"}\n');
    writeFileSync(doomed, '{"type":"session","id":"doomed","title":"Doomed"}\n');
    mkdirSync(join(dir, "doomed"));
    writeFileSync(join(dir, "doomed", "artifact.txt"), "x");

    // A read-only artifacts folder cannot lose its file, so the cleanup fails part-way.
    chmodSync(join(dir, "doomed"), 0o500);
    try {
      await expect(new SessionRegistry().remove(doomed, current)).rejects.toThrow();
    } finally {
      chmodSync(join(dir, "doomed"), 0o700);
    }

    // The session is still on disk and listed, so it can be deleted again.
    expect(existsSync(doomed)).toBe(true);
    expect((await new SessionRegistry().list(current)).map(({ path }) => path)).toContain(doomed);
  });

  test("remove refuses with a deletion error that names the cause", async () => {
    const dir = tmpSessionDir();
    const current = join(dir, "current.jsonl");
    writeFileSync(current, '{"type":"session","id":"current"}\n');

    await expect(new SessionRegistry().remove(current, current)).rejects.toBeInstanceOf(
      SessionDeletionError,
    );
  });

  test("remove refuses the current session and anything that is not a sibling session", async () => {
    const dir = tmpSessionDir();
    const current = join(dir, "current.jsonl");
    writeFileSync(current, '{"type":"session","id":"current"}\n');
    writeFileSync(join(dir, "notes.jsonl"), "not a session\n");
    const outside = tmpSessionDir();
    writeFileSync(join(outside, "x.jsonl"), '{"type":"session","id":"x"}\n');

    // The path comes from the webview, so each of these is rejected before anything is removed.
    const registry = new SessionRegistry();
    for (const path of [
      current,
      join(dir, "notes.jsonl"),
      join(outside, "x.jsonl"),
      join(dir, "..", "x.jsonl"),
    ]) {
      await expect(registry.remove(path, current)).rejects.toThrow();
    }
    expect([current, join(dir, "notes.jsonl"), join(outside, "x.jsonl")].every(existsSync)).toBe(
      true,
    );
  });
});
