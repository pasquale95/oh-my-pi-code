// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import { afterEach, describe, expect, test } from "bun:test";
import { findGitHubIssues, parseGitHubRemote } from "./github-issues";
import type { VscodeEnv } from "./vscode-env";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  l10n.config({ contents: {} });
});

/**
 * Builds a VS Code facade with one git repository and a signed-in GitHub session.
 *
 * @param remotes the repository's remotes
 * @param trackedRemote the remote the checked-out branch tracks, if any
 * @returns the fake facade
 */
function fakeEnv(
  remotes: { name: string; fetchUrl?: string }[],
  trackedRemote?: string,
): VscodeEnv {
  const HEAD = trackedRemote ? { upstream: { remote: trackedRemote } } : undefined;
  const repository = { state: { remotes, HEAD } };

  return {
    extensions: {
      getExtension: () => ({
        isActive: true,
        exports: { getAPI: () => ({ repositories: [repository], getRepository: () => null }) },
      }),
    },
    authentication: {
      getSession: async () => ({ accessToken: "token" }),
    },
  } as unknown as VscodeEnv;
}

/**
 * Replaces fetch with canned responses, one per call, and records each requested URL.
 *
 * @param pages the status, JSON body, optional Link header and other headers of each response, in call order
 * @returns the URLs requested so far
 */
function stubFetch(
  ...pages: { status: number; body: unknown; link?: string; headers?: Record<string, string> }[]
): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (url: URL | string) => {
    const page = pages[Math.min(urls.length, pages.length - 1)]!;
    urls.push(String(url));

    return Response.json(page.body, {
      status: page.status,
      headers: { ...page.headers, ...(page.link ? { link: page.link } : {}) },
    });
  }) as unknown as typeof fetch;

  return urls;
}

/**
 * Collects every catalog the loader yields.
 *
 * @param env the VS Code facade
 * @returns the first page followed by each later page
 */
async function loadAll(env: VscodeEnv): Promise<unknown[]> {
  return Array.fromAsync(findGitHubIssues(env, undefined, new AbortController().signal));
}

describe("parseGitHubRemote", () => {
  test.each([
    ["https://github.com/owner/repo.git", "owner/repo"],
    ["https://github.com/owner/repo", "owner/repo"],
    ["git@github.com:owner/my.repo.git", "owner/my.repo"],
    ["ssh://git@github.com/owner/repo.git", "owner/repo"],
    ["ssh://git@github.com:22/owner/repo.git", "owner/repo"],
    ["https://user@GitHub.com/owner/repo/", "owner/repo"],
  ])("reads %s", (url, expected) => {
    expect(parseGitHubRemote(url)).toBe(expected);
  });

  test.each([
    "git@gitlab.com:owner/repo.git",
    "https://notgithub.com/owner/repo.git",
    "https://gitlab.com/github.com/owner/repo.git",
    "https://github.com.evil.com/owner/repo.git",
    "https://github.example.com/owner/repo.git",
    "git@company.ghe.com:owner/repo.git",
  ])("ignores %s", (url) => {
    expect(parseGitHubRemote(url)).toBeUndefined();
  });
});

describe("findGitHubIssues", () => {
  test("prefers origin and marks pull requests and drafts", async () => {
    stubFetch({
      status: 200,
      body: [
        { number: 3, title: "Draft", pull_request: {}, draft: true },
        { number: 2, title: "Fix", pull_request: {}, draft: false },
        { number: 1, title: "Bug" },
        { title: "malformed" },
      ],
    });
    const env = fakeEnv([
      { name: "fork", fetchUrl: "git@github.com:me/fork.git" },
      { name: "origin", fetchUrl: "https://github.com/owner/repo.git" },
    ]);

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [
          { number: 3, title: "Draft", isPullRequest: true, isDraft: true },
          { number: 2, title: "Fix", isPullRequest: true, isDraft: false },
          { number: 1, title: "Bug", isPullRequest: false, isDraft: false },
        ],
      },
    ]);
  });

  test("prefers the remote the current branch tracks over origin", async () => {
    const urls = stubFetch({ status: 200, body: [{ number: 1, title: "Bug" }] });
    const env = fakeEnv(
      [
        { name: "origin", fetchUrl: "git@github.com:me/fork.git" },
        { name: "upstream", fetchUrl: "git@github.com:owner/repo.git" },
      ],
      "upstream",
    );

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [{ number: 1, title: "Bug", isPullRequest: false, isDraft: false }],
      },
    ]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toStartWith("https://api.github.com/repos/owner/repo/");
  });

  test.each([
    ["has no open entries", 200, []],
    ["is forbidden", 403, { message: "Resource not accessible by integration" }],
    ["is deleted or private", 404, {}],
    ["is gone", 410, {}],
  ])("lists origin when the tracked fork %s", async (_case, status, body) => {
    const urls = stubFetch({ status, body }, { status: 200, body: [{ number: 1, title: "Bug" }] });
    const env = fakeEnv(
      [
        { name: "origin", fetchUrl: "git@github.com:owner/repo.git" },
        { name: "fork", fetchUrl: "git@github.com:me/fork.git" },
      ],
      "fork",
    );

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [{ number: 1, title: "Bug", isPullRequest: false, isDraft: false }],
      },
    ]);
    expect(urls.map((url) => new URL(url).pathname)).toEqual([
      "/repos/me/fork/issues",
      "/repos/owner/repo/issues",
    ]);
  });

  test("falls back from an empty origin to upstream only, never to another fork", async () => {
    const urls = stubFetch({ status: 200, body: [] });
    const env = fakeEnv([
      { name: "alice", fetchUrl: "git@github.com:alice/fork.git" },
      { name: "origin", fetchUrl: "git@github.com:me/fork.git" },
      { name: "upstream", fetchUrl: "git@github.com:owner/repo.git" },
    ]);

    expect(await loadAll(env)).toEqual([
      { repo: "me/fork", issues: [], warning: "No open issues or pull requests." },
    ]);
    expect(urls.map((url) => new URL(url).pathname)).toEqual([
      "/repos/me/fork/issues",
      "/repos/owner/repo/issues",
    ]);
  });

  test("uses a GitHub remote with any name when there is no better one", async () => {
    stubFetch({ status: 200, body: [{ number: 1, title: "Bug" }] });
    const env = fakeEnv([
      { name: "origin", fetchUrl: "git@gitlab.com:owner/repo.git" },
      { name: "mirror", fetchUrl: "git@github.com:owner/mirror.git" },
    ]);

    expect(await loadAll(env)).toEqual([expect.objectContaining({ repo: "owner/mirror" })]);
  });

  test("asks a repository once when two remotes spell it differently", async () => {
    const urls = stubFetch({ status: 200, body: [] });
    const env = fakeEnv([
      { name: "origin", fetchUrl: "git@github.com:Owner/Repo.git" },
      { name: "upstream", fetchUrl: "https://github.com/owner/repo" },
    ]);

    await loadAll(env);

    expect(urls).toHaveLength(1);
  });

  test("an unreachable upstream does not turn an empty origin into a failure", async () => {
    stubFetch({ status: 200, body: [] }, { status: 404, body: {} });
    const env = fakeEnv([
      { name: "origin", fetchUrl: "git@github.com:owner/repo.git" },
      { name: "upstream", fetchUrl: "git@github.com:gone/repo.git" },
    ]);

    expect(await loadAll(env)).toEqual([
      { repo: "owner/repo", issues: [], warning: "No open issues or pull requests." },
    ]);
  });

  test.each([
    ["an exhausted rate limit", { status: 403, headers: { "x-ratelimit-remaining": "0" } }],
    ["a secondary rate limit", { status: 403, headers: { "retry-after": "60" } }],
    [
      "a secondary rate limit told only by its message",
      {
        status: 403,
        headers: { "x-ratelimit-remaining": "4999" },
        body: { message: "You have exceeded a secondary rate limit." },
      },
    ],
    ["a rate limit with its own status", { status: 429 }],
    ["a rejected token", { status: 401 }],
  ])("stops at %s without asking the next repository", async (_case, answer) => {
    const urls = stubFetch({ body: {}, ...answer } as Parameters<typeof stubFetch>[0]);
    const env = fakeEnv([
      { name: "origin", fetchUrl: "git@github.com:me/fork.git" },
      { name: "upstream", fetchUrl: "git@github.com:owner/repo.git" },
    ]);

    expect(await loadAll(env)).toEqual([
      { repo: "me/fork", issues: [], warning: "Couldn’t load GitHub issues." },
    ]);
    expect(urls).toHaveLength(1);
  });

  test("holds back an empty first page until a later page has entries", async () => {
    stubFetch(
      {
        status: 200,
        body: [{ title: "malformed" }],
        link: '<https://api.github.com/x?page=2>; rel="next"',
      },
      { status: 200, body: [{ number: 1, title: "Bug" }] },
    );
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [{ number: 1, title: "Bug", isPullRequest: false, isDraft: false }],
      },
    ]);
  });

  test.each(["before the first request", "during the first request"])(
    "yields nothing when cancelled %s",
    async (moment) => {
      // The stub cancels the scan itself, so its request fails the way an aborted fetch does.
      const scan = new AbortController();
      let requests = 0;
      globalThis.fetch = (async () => {
        requests += 1;
        scan.abort();
        throw scan.signal.reason;
      }) as unknown as typeof fetch;
      const isEarly = moment === "before the first request";
      if (isEarly) {
        scan.abort();
      }
      const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

      expect(await Array.fromAsync(findGitHubIssues(env, undefined, scan.signal))).toEqual([]);
      expect(requests).toBe(isEarly ? 0 : 1);
    },
  );

  test("follows the Link header's page and cursor without fetching its URL", async () => {
    const urls = stubFetch(
      {
        status: 200,
        body: [{ number: 9, title: "New" }],
        link: '<https://evil.example/steal?page=2&state=closed>; rel="next"',
      },
      {
        status: 200,
        body: [{ number: 1, title: "Old" }],
        link: '<https://api.github.com/x?page=1>; rel="prev", <https://api.github.com/x?after=Y3Vy%2Bc29y>; rel="next"',
      },
      { status: 200, body: [] },
    );
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [{ number: 9, title: "New", isPullRequest: false, isDraft: false }],
      },
      {
        repo: "owner/repo",
        issues: [{ number: 1, title: "Old", isPullRequest: false, isDraft: false }],
      },
      { repo: "owner/repo", issues: [] },
    ]);
    expect(urls).toEqual([
      "https://api.github.com/repos/owner/repo/issues?state=open&per_page=100&page=1",
      "https://api.github.com/repos/owner/repo/issues?state=open&per_page=100&page=2",
      "https://api.github.com/repos/owner/repo/issues?state=open&per_page=100&after=Y3Vy%2Bc29y",
    ]);
  });

  test("ends the list quietly when a later page fails", async () => {
    stubFetch(
      {
        status: 200,
        body: [{ number: 9, title: "New" }],
        link: '<https://api.github.com/x?page=2>; rel="next"',
      },
      { status: 500, body: { message: "Server Error" } },
    );
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

    expect(await loadAll(env)).toEqual([
      {
        repo: "owner/repo",
        issues: [{ number: 9, title: "New", isPullRequest: false, isDraft: false }],
      },
    ]);
  });

  test("aborts the page in flight and fetches no more when cancelled", async () => {
    // Page 1 answers at once; page 2 hangs until its fetch signal aborts.
    const urls: string[] = [];
    const page2Started = Promise.withResolvers<void>();
    globalThis.fetch = (async (url: URL, init: RequestInit) => {
      urls.push(String(url));
      if (urls.length === 1) {
        return Response.json([{ number: 9, title: "New" }], {
          headers: { link: '<https://api.github.com/x?page=2>; rel="next"' },
        });
      }
      page2Started.resolve();
      const aborted = Promise.withResolvers<never>();
      init.signal?.addEventListener("abort", () => aborted.reject(init.signal?.reason));
      return aborted.promise;
    }) as unknown as typeof fetch;
    const scan = new AbortController();
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);
    const pages = findGitHubIssues(env, undefined, scan.signal);

    // Cancel while page 2 is loading; the scan must end without another request.
    await pages.next();
    const second = pages.next();
    await page2Started.promise;
    scan.abort();

    expect(await second).toEqual({ done: true, value: undefined });
    expect(urls).toHaveLength(2);
  });

  test("warns when no remote is on GitHub", async () => {
    const env = fakeEnv([{ name: "origin", fetchUrl: "git@gitlab.com:owner/repo.git" }]);

    expect(await loadAll(env)).toEqual([
      { repo: "", issues: [], warning: expect.stringContaining("No github.com repository") },
    ]);
  });

  test("warns in the display language", async () => {
    l10n.config({ contents: { "Couldn’t load GitHub issues.": "Impossibile caricare." } });
    stubFetch({ status: 500, body: {} });
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

    expect(await loadAll(env)).toEqual([
      { repo: "owner/repo", issues: [], warning: "Impossibile caricare." },
    ]);
  });

  test("warns when the git extension is missing", async () => {
    const env = { extensions: { getExtension: () => undefined } } as unknown as VscodeEnv;

    expect(await loadAll(env)).toEqual([
      { repo: "", issues: [], warning: expect.stringContaining("No github.com repository") },
    ]);
  });

  test("warns without prompting when the user is not signed in", async () => {
    const options: unknown[] = [];
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);
    Object.assign(env, {
      authentication: {
        getSession: async (_provider: string, _scopes: string[], option: unknown) => {
          options.push(option);
          return undefined;
        },
      },
    });

    expect(await loadAll(env)).toEqual([
      { repo: "owner/repo", issues: [], warning: expect.stringContaining("Accounts menu") },
    ]);
    expect(options).toEqual([undefined]);
  });

  test("warns when GitHub rejects the first request", async () => {
    stubFetch({ status: 404, body: { message: "Not Found" } });
    const env = fakeEnv([{ name: "origin", fetchUrl: "https://github.com/owner/repo" }]);

    expect(await loadAll(env)).toEqual([
      { repo: "owner/repo", issues: [], warning: "Couldn’t load GitHub issues." },
    ]);
  });
});
