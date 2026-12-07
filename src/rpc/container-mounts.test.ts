// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { describe, expect, test } from "bun:test";
import type { ContainerMount } from "../protocol/container";
import { ContainerMountError } from "../protocol/errors";
import {
  buildMountArgs,
  CONTAINER_STATE_VOLUME,
  containerSessionDir,
  containerSessionLabel,
  isVisibleInContainer,
  parseMountEntry,
  resolveMounts,
  runtimeLabel,
} from "./container-mounts";

const HOME = "/home/me";

describe("parseMountEntry", () => {
  test("defaults to ro and keeps user flags unchanged", () => {
    expect(parseMountEntry("/data", HOME)).toEqual({ hostPath: "/data", flags: ["ro"] });
    expect(parseMountEntry("/data:rw", HOME).flags).toEqual(["rw"]);
    expect(parseMountEntry("/data:ro,z", HOME).flags).toEqual(["ro", "z"]);
  });

  test("passes empty flag segments through and defaults only without a colon", () => {
    expect(parseMountEntry("/p:", HOME).flags).toEqual([""]);
    expect(parseMountEntry("/p:rw,,z", HOME).flags).toEqual(["rw", "", "z"]);
  });

  test("expands ~ with the home folder", () => {
    expect(parseMountEntry("~/.agents", HOME).hostPath).toBe("/home/me/.agents");
    expect(parseMountEntry("~", HOME).hostPath).toBe(HOME);
  });

  test("allows commas in the path", () => {
    expect(parseMountEntry("/a,b/c:rw", HOME)).toEqual({ hostPath: "/a,b/c", flags: ["rw"] });
  });

  test("rejects a relative path, naming the entry", () => {
    expect(() => parseMountEntry("rel/dir", HOME)).toThrow(ContainerMountError);
    expect(() => parseMountEntry("rel/dir", HOME)).toThrow("rel/dir");
  });

  test("rejects a path with a colon", () => {
    expect(() => parseMountEntry("/a:b:ro", HOME)).toThrow(ContainerMountError);
    expect(() => parseMountEntry("/a:b:ro", HOME)).toThrow("/a:b:ro");
  });
});

describe("resolveMounts", () => {
  const present = new Set([
    "/ws/a",
    "/ws/b",
    "/g",
    "/p",
    "/p2",
    "/ws-file",
    "/user",
    "/sessions/x",
  ]);
  const base = {
    home: HOME,
    workspaceFolders: ["/ws/a", "/ws/b"],
    sessionDir: "/sessions/x",
    globalMounts: [] as string[],
    projectMounts: { folderValues: [] as (string[] | undefined)[] },
    exists: async (path: string) => present.has(path),
  };
  const find = (mounts: readonly ContainerMount[], path: string) =>
    mounts.find((mount) => mount.containerPath === path);

  test("adds the state volume, the sessions bind and the workspace folders", async () => {
    const { mounts, warnings } = await resolveMounts(base);
    expect(warnings).toEqual([]);
    expect(mounts[0]).toEqual({
      containerPath: "/home/me/.omp",
      volume: CONTAINER_STATE_VOLUME,
      flags: [],
      source: "state",
    });
    expect(find(mounts, "/sessions/x")).toMatchObject({ hostPath: "/sessions/x", flags: ["rw"] });
    expect(find(mounts, "/ws/b")).toMatchObject({
      hostPath: "/ws/b",
      flags: ["rw"],
      source: "automatic",
    });
  });

  test("a sessions folder with a trailing slash mounts at its normalized path", async () => {
    const { mounts } = await resolveMounts({ ...base, sessionDir: "/sessions/x/" });
    expect(find(mounts, "/sessions/x")).toMatchObject({ hostPath: "/sessions/x" });
  });

  test("skips a missing workspace folder with a warning naming it", async () => {
    const { mounts, warnings } = await resolveMounts({
      ...base,
      workspaceFolders: ["/ws/a", "/ws/gone"],
    });
    expect(find(mounts, "/ws/gone")).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("/ws/gone");
  });

  test("skips a missing setting path with a warning naming it", async () => {
    const { mounts, warnings } = await resolveMounts({
      ...base,
      globalMounts: ["/nope"],
      projectMounts: { folderValues: [["/nope2"]] },
    });
    expect(find(mounts, "/nope")).toBeUndefined();
    expect(find(mounts, "/nope2")).toBeUndefined();
    expect(warnings.map((w) => w.includes("/nope"))).toEqual([true, true]);
  });

  test("a project entry overrides an automatic workspace mount", async () => {
    const { mounts } = await resolveMounts({
      ...base,
      projectMounts: { folderValues: [["/ws/b:ro"]] },
    });
    expect(find(mounts, "/ws/b")).toMatchObject({ flags: ["ro"], source: "project" });
  });

  test("project overrides global at the same path", async () => {
    const { mounts } = await resolveMounts({
      ...base,
      globalMounts: ["/g:ro"],
      projectMounts: { folderValues: [], workspaceValue: ["/g:rw"] },
    });
    expect(find(mounts, "/g")).toMatchObject({ flags: ["rw"], source: "project" });
  });

  test("global overrides automatic", async () => {
    const { mounts } = await resolveMounts({ ...base, globalMounts: ["/ws/a"] });
    expect(find(mounts, "/ws/a")).toMatchObject({ flags: ["ro"], source: "global" });
  });

  test("project priority is working folder, other folders, workspace, user", async () => {
    const entry = (flag: string) => [`/p:${flag}`];
    const order = async (projectMounts: Parameters<typeof resolveMounts>[0]["projectMounts"]) =>
      find((await resolveMounts({ ...base, projectMounts })).mounts, "/p")?.flags[0];

    expect(
      await order({
        folderValues: [entry("work"), entry("other")],
        workspaceValue: entry("ws"),
        userValue: entry("user"),
      }),
    ).toBe("work");
    expect(
      await order({
        folderValues: [undefined, entry("other"), entry("other2")],
        workspaceValue: entry("ws"),
        userValue: entry("user"),
      }),
    ).toBe("other");
    expect(
      await order({
        folderValues: [undefined],
        workspaceValue: entry("ws"),
        userValue: entry("user"),
      }),
    ).toBe("ws");
    expect(await order({ folderValues: [undefined], userValue: entry("user") })).toBe("user");
  });

  test("a folder value does not hide the workspace array", async () => {
    const { mounts } = await resolveMounts({
      ...base,
      projectMounts: { folderValues: [["/p"]], workspaceValue: ["/p2"] },
    });
    expect(find(mounts, "/p")).toBeDefined();
    expect(find(mounts, "/p2")).toBeDefined();
  });

  test("a rejected entry throws", async () => {
    await expect(resolveMounts({ ...base, globalMounts: ["rel"] })).rejects.toThrow(
      ContainerMountError,
    );
  });

  test("relabel adds rw,z to the automatic binds only", async () => {
    const { mounts } = await resolveMounts({
      ...base,
      relabel: true,
      globalMounts: ["/g"],
    });
    expect(find(mounts, "/sessions/x")?.flags).toEqual(["rw", "z"]);
    expect(find(mounts, "/ws/a")?.flags).toEqual(["rw", "z"]);
    expect(find(mounts, "/g")?.flags).toEqual(["ro"]);
  });

  test("relabel rejects an automatic bind path containing a colon", async () => {
    await expect(
      resolveMounts({
        ...base,
        relabel: true,
        workspaceFolders: ["/ws/a:b"],
        exists: async () => true,
      }),
    ).rejects.toThrow(/\/ws\/a:b.*omp\.container\.selinuxRelabel/);
  });

  test("a colon in a workspace path is accepted without relabel", async () => {
    const { mounts } = await resolveMounts({
      ...base,
      workspaceFolders: ["/ws/a:b"],
      exists: async () => true,
    });
    expect(find(mounts, "/ws/a:b")).toBeDefined();
  });
});

describe("buildMountArgs", () => {
  test("renders a volume, ro/rw binds and -v for other flags", () => {
    const mounts: ContainerMount[] = [
      { containerPath: "/h/.omp", volume: "v", flags: [], source: "state" },
      { containerPath: "/a", hostPath: "/a", flags: ["ro"], source: "global" },
      { containerPath: "/b", hostPath: "/b", flags: ["rw"], source: "automatic" },
      { containerPath: "/c", hostPath: "/c", flags: ["ro", "z"], source: "project" },
      { containerPath: "/d", hostPath: "/d", flags: ["rw", "z"], source: "automatic" },
    ];
    expect(buildMountArgs(mounts)).toEqual([
      "--mount",
      "type=volume,source=v,target=/h/.omp",
      "--mount",
      "type=bind,source=/a,target=/a,readonly",
      "--mount",
      "type=bind,source=/b,target=/b",
      "-v",
      "/c:/c:ro,z",
      "-v",
      "/d:/d:rw,z",
    ]);
  });

  test("quotes a comma path and doubles its quotes", () => {
    const mounts: ContainerMount[] = [
      { containerPath: '/a,b"c', hostPath: '/a,b"c', flags: ["rw"], source: "automatic" },
    ];
    expect(buildMountArgs(mounts)).toEqual([
      "--mount",
      'type=bind,"source=/a,b""c","target=/a,b""c"',
    ]);
  });

  test("quotes a path with a newline", () => {
    const mounts: ContainerMount[] = [
      { containerPath: "/a\nb", hostPath: "/a\nb", flags: ["rw"], source: "automatic" },
    ];
    expect(buildMountArgs(mounts)).toEqual(["--mount", 'type=bind,"source=/a\nb","target=/a\nb"']);
  });
});

describe("isVisibleInContainer", () => {
  const bind = (path: string, hostPath = path): ContainerMount => ({
    containerPath: path,
    hostPath,
    flags: ["rw"],
    source: "automatic",
  });
  const state: ContainerMount = {
    containerPath: "/home/me/.omp",
    volume: CONTAINER_STATE_VOLUME,
    flags: [],
    source: "state",
  };

  test("a path under a same-path bind is visible", () => {
    expect(isVisibleInContainer("/ws/a/src/x.ts", [bind("/ws/a")])).toBe(true);
    expect(isVisibleInContainer("/ws/a", [bind("/ws/a")])).toBe(true);
  });

  test("a path under the state volume is hidden", () => {
    expect(isVisibleInContainer("/home/me/.omp/agent/x", [state])).toBe(false);
  });

  test("a sessions bind nested under the volume is visible", () => {
    const sessions = bind("/home/me/.omp/agent/container/sessions/docker/a-1");
    expect(isVisibleInContainer(`${sessions.containerPath}/s.jsonl`, [state, sessions])).toBe(true);
  });

  test("the prefix is segment-aware", () => {
    expect(isVisibleInContainer("/ws/ab/x", [bind("/ws/a")])).toBe(false);
  });

  test("no mount means not visible", () => {
    expect(isVisibleInContainer("/elsewhere", [bind("/ws/a")])).toBe(false);
  });

  test("a bind of a different host path is not visible", () => {
    expect(isVisibleInContainer("/ws/a/x", [bind("/ws/a", "/other")])).toBe(false);
  });
});

describe("container session paths", () => {
  test("derives the folder from the label and the real working folder", () => {
    const dir = containerSessionDir(HOME, "docker", "/ws/my-repo");
    expect(dir).toMatch(
      /^\/home\/me\/\.omp\/agent\/container\/sessions\/docker\/my-repo-[0-9a-f]{64}\/$/,
    );
    expect(containerSessionDir(HOME, "docker", "/ws/other")).not.toBe(dir);
  });

  test("the runtime label is the file name of the setting", () => {
    expect(runtimeLabel("/usr/local/bin/podman")).toBe("podman");
    expect(runtimeLabel("docker")).toBe("docker");
  });

  test("round-trips the label and returns undefined for host sessions", () => {
    const file = `${containerSessionDir(HOME, "podman", "/ws/r")}s.jsonl`;
    expect(containerSessionLabel(HOME, file)).toBe("podman");
    expect(containerSessionLabel(HOME, "/home/me/.omp/agent/sessions/x/s.jsonl")).toBeUndefined();
    expect(
      containerSessionLabel(HOME, "/home/me/.omp/agent/container/sessions/podman"),
    ).toBeUndefined();
  });
});
