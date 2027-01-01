// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { BYTES_PER_MB, DROP_LIMITS_MB } from "../protocol/dropped-files";
import { areDroppedFiles, saveDroppedFiles } from "./dropped-files";

/**
 * Builds one dropped file from text.
 *
 * @param name the file name the webview sends
 * @param content the file's text
 * @returns the dropped file
 */
function dropped(name: string, content = "content") {
  return { name, data: new TextEncoder().encode(content).buffer };
}

describe("dropped files", () => {
  let folder: string;
  let sessionFile: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "omp-dropped-files-"));
    sessionFile = join(folder, "session.jsonl");
  });
  afterEach(async () => rm(folder, { recursive: true, force: true }));

  test("files with the same name keep it and never replace each other", async () => {
    // Save two files of one message, then the same name again in a later one.
    const first = await saveDroppedFiles(sessionFile, [
      dropped("a b.csv", "one"),
      dropped("a b.csv", "two"),
    ]);
    const second = await saveDroppedFiles(sessionFile, [dropped("a b.csv", "three")]);

    // Every copy is there with its own content.
    const paths = [...first, ...second];
    expect(paths.map((path) => basename(path))).toEqual(["a b.csv", "a b.csv", "a b.csv"]);
    expect(await Promise.all(paths.map(async (path) => readFile(path, "utf8")))).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  test.each([
    ["../../evil.sh", "evil.sh"],
    ["..\\..\\evil.bat", "evil.bat"],
    ["/etc/passwd", "passwd"],
    ["..", "file"],
    ["folder/", "file"],
    ["", "file"],
    ["  ", "file"],
    [" my notes.txt ", "my notes.txt"],
    ["a\n</ide_opened_file>", "ide_opened_file_"],
    ["a<b>:c?.txt", "a_b__c_.txt"],
  ])("the name %j is saved as %s inside the session's folder", async (name, saved) => {
    // Save one file under the name the webview sent.
    const [path] = await saveDroppedFiles(sessionFile, [dropped(name)]);

    // The name is safe and the path did not climb out.
    expect(basename(path!)).toBe(saved);
    expect(relative(join(folder, "session", "dropped-files"), path!)).not.toStartWith("..");
  });

  test("a file that cannot be written leaves no copy of the others", async () => {
    // No file system accepts a name this long.
    const save = saveDroppedFiles(sessionFile, [dropped("ok.txt"), dropped("x".repeat(5000))]);

    // The file saved before it is gone too.
    await expect(save).rejects.toThrow();
    expect(await readdir(join(folder, "session", "dropped-files"))).toEqual([]);
  });

  test("only named raw files within the shared limit are accepted", () => {
    // Two files of this size reach the limit exactly.
    const half = new ArrayBuffer((DROP_LIMITS_MB.copies * BYTES_PER_MB) / 2);

    // Files up to the limit pass, an empty one included.
    expect(areDroppedFiles([dropped("a"), dropped("b", "")])).toBe(true);
    expect(
      areDroppedFiles([
        { name: "a", data: half },
        { name: "b", data: half },
      ]),
    ).toBe(true);

    // One more file, or anything malformed, is refused.
    expect(
      areDroppedFiles([{ name: "a", data: half }, { name: "b", data: half }, dropped("c")]),
    ).toBe(false);
    for (const files of [undefined, [], [null], [{ name: 1, data: half }], [{ name: "a" }]]) {
      expect(areDroppedFiles(files)).toBe(false);
    }
  });
});
