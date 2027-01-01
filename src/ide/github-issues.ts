// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import * as l10n from "@vscode/l10n";
import type * as vscode from "vscode";
import type { IssueCatalog, IssueSummary } from "../protocol/webview-messages";
import type { VscodeEnv } from "./vscode-env";

// The slice of the built-in git extension's API this module reads.
interface GitRemote {
  readonly name: string;
  readonly fetchUrl?: string;
}
interface GitRepository {
  readonly state: {
    readonly remotes: readonly GitRemote[];
    // The checked-out branch; `upstream` names the remote it tracks, when it tracks one.
    readonly HEAD?: { readonly upstream?: { readonly remote: string } };
  };
}
interface GitApi {
  readonly repositories: readonly GitRepository[];
  getRepository(uri: vscode.Uri): GitRepository | null;
}
interface GitExtension {
  getAPI(version: 1): GitApi;
}

// Matches a whole github.com remote: URL forms (https, ssh, git, optional user and port) or
// the scp-like `user@github.com:` form. Other hosts, Enterprise domains included, never match.
const GITHUB_REMOTE =
  /^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|[\w.-]+@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

const FETCH_TIMEOUT_MS = 10_000;

/**
 * Reads `owner/repo` from a github.com remote URL.
 *
 * @param url a git remote fetch URL
 * @returns `owner/repo`, or undefined for other hosts
 */
export function parseGitHubRemote(url: string): string | undefined {
  const match = GITHUB_REMOTE.exec(url);

  return match ? `${match[1]}/${match[2]}` : undefined;
}

/**
 * Loads the open issues and pull requests of the GitHub repository that owns a file, one page at a time.
 *
 * Never opens a sign-in dialog; without access, VS Code shows a sign-in entry in the Accounts menu.
 * A repository without open entries or access, such as a fork, gives way to origin, then upstream.
 * A failure before the first entries becomes a warning; a later failure ends the list early.
 *
 * @param env the VS Code facade
 * @param file the active file, used to pick its repository; the first repository otherwise
 * @param signal stops loading pages once aborted
 * @returns the first page as a catalog, or an empty one carrying a warning, then each later page newest first
 */
export async function* findGitHubIssues(
  env: VscodeEnv,
  file: vscode.Uri | undefined,
  signal: AbortSignal,
): AsyncGenerator<IssueCatalog> {
  // Order the GitHub remotes: the one the current branch tracks, then origin, then upstream, then the others.
  const repository = await gitRepository(env, file);
  const remotes = repository?.state.remotes ?? [];
  const tracked = repository?.state.HEAD?.upstream?.remote;
  const names = ["upstream", "origin", tracked];
  const candidates = remotes
    .flatMap(({ name, fetchUrl }) => {
      const repo = parseGitHubRemote(fetchUrl ?? "");

      return repo ? [{ repo, rank: names.lastIndexOf(name) }] : [];
    })
    .sort((a, b) => b.rank - a.rank);
  const [first] = candidates;
  if (!first) {
    yield {
      repo: "",
      issues: [],
      warning: l10n.t("No github.com repository in this workspace."),
    };
    return;
  }
  const preferred = first.repo;

  // Any other remote can be a stranger's fork, so it counts only when it is the best one there is.
  // GitHub ignores case in names, so each repository is asked once whatever its spelling.
  const repos = new Map(
    candidates
      .filter((candidate) => candidate === first || candidate.rank >= 0)
      .map(({ repo }) => [repo.toLowerCase(), repo]),
  );

  let loaded = false;
  let answered = false;
  try {
    // Without options VS Code shows no dialog, only an Accounts-menu entry to grant this extension access.
    const session = await env.authentication.getSession("github", ["repo"]);
    if (!session) {
      yield {
        repo: preferred,
        issues: [],
        warning: l10n.t(
          "Allow GitHub access from the Accounts menu to list issues and pull requests.",
        ),
      };
      return;
    }

    for (const repo of repos.values()) {
      // Load every page of open issues; GitHub lists pull requests among them.
      let next: URLSearchParams | undefined = new URLSearchParams({ page: "1" });
      while (next && !signal.aborted) {
        // Page URLs are always built here, so the token only ever goes to api.github.com.
        const url = new URL(`https://api.github.com/repos/${repo}/issues?state=open&per_page=100`);
        for (const [key, value] of next) {
          url.searchParams.set(key, value);
        }
        const response = await fetch(url, {
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${session.accessToken}`,
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
        });
        if (await isUnavailable(response)) {
          break;
        }
        if (!response.ok) {
          throw new Error(`GitHub answered ${response.status}`);
        }
        const issues = toIssues(await response.json());
        answered = true;
        next = nextPage(response.headers.get("link"));

        // Hold back empty pages until the first entries, so another page or repository can still answer.
        if (loaded || issues.length > 0) {
          yield { repo, issues };
          loaded = true;
        }
      }

      // The list shows one repository, so the first one with entries is the last one asked.
      if (loaded || signal.aborted) {
        return;
      }
    }

    // One repository that answered is enough to know there is nothing open.
    yield {
      repo: preferred,
      issues: [],
      warning: answered
        ? l10n.t("No open issues or pull requests.")
        : l10n.t("Couldn’t load GitHub issues."),
    };
  } catch {
    if (!loaded && !signal.aborted) {
      yield { repo: preferred, issues: [], warning: l10n.t("Couldn’t load GitHub issues.") };
    }
  }
}

/**
 * Tells whether GitHub refused only this repository, so another one can still answer.
 *
 * @param response GitHub's answer; the body of a 403 is consumed
 * @returns true for a deleted, private or forbidden repository; false for a rate limit, which also uses 403
 */
async function isUnavailable(response: Response): Promise<boolean> {
  const { status, headers } = response;
  if (status !== 403) {
    return status === 404 || status === 410;
  }

  // A secondary rate limit can come without either header, and then only its message tells.
  return (
    headers.get("x-ratelimit-remaining") !== "0" &&
    !headers.has("retry-after") &&
    !/rate limit/i.test(await response.text())
  );
}

/**
 * Reads where the next page starts from GitHub's Link header.
 *
 * Large repositories page by an `after` cursor instead of a page number, so both are kept.
 * Only these values are taken; the linked URL itself is never fetched.
 *
 * @param link the response's Link header
 * @returns the `page` and `after` parameters of the next page, or undefined on the last page
 */
function nextPage(link: string | null): URLSearchParams | undefined {
  const target = /<([^>]*)>\s*;\s*rel="next"/.exec(link ?? "")?.[1];
  if (target === undefined || !URL.canParse(target)) {
    return undefined;
  }

  // Keep only the paging parameters, so the link cannot change what is requested.
  const linked = new URL(target).searchParams;
  const params = new URLSearchParams();
  for (const key of ["page", "after"]) {
    const value = linked.get(key);
    if (value !== null) {
      params.set(key, value);
    }
  }

  return params.size > 0 ? params : undefined;
}

/**
 * Finds the git repository that owns a file through the built-in git extension.
 *
 * @param env the VS Code facade
 * @param file the file whose repository is wanted
 * @returns the owning repository, the first one, or undefined when git is unavailable
 */
async function gitRepository(
  env: VscodeEnv,
  file: vscode.Uri | undefined,
): Promise<GitRepository | undefined> {
  // The git extension can be disabled, or its API can refuse to load.
  try {
    const extension = env.extensions.getExtension<GitExtension>("vscode.git");
    if (!extension) {
      return undefined;
    }
    const api = (extension.isActive ? extension.exports : await extension.activate()).getAPI(1);

    return (file && api.getRepository(file)) ?? api.repositories[0];
  } catch {
    return undefined;
  }
}

/**
 * Keeps the fields the palette needs from a GitHub issues response.
 *
 * @param body the parsed response body, untrusted
 * @returns issues and pull requests with a numeric number and a string title
 */
function toIssues(body: unknown): IssueSummary[] {
  if (!Array.isArray(body)) {
    return [];
  }

  return body.flatMap((item: Record<string, unknown>) =>
    typeof item?.number === "number" && typeof item.title === "string"
      ? [
          {
            number: item.number,
            title: item.title,
            isPullRequest: item.pull_request !== undefined,
            isDraft: item.draft === true,
          },
        ]
      : [],
  );
}
