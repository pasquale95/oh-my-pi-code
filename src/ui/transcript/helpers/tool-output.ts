// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

import { patchInputPaths } from "@oh-my-pi/pi-utils/edit-input-paths";
import { isRecord } from "../../../protocol/json";

// The pinned native views mix invocation fields into their result bodies.
const INPUT_SECTIONS: Record<string, string> = {
  bash: ":scope > .tv-cmd",
  eval: ".tv-cell > .tv-out:first-child:has(> .tv-out-title)",
  js: ".tv-cell > .tv-out:first-child:has(> .tv-out-title)",
  python: ".tv-cell > .tv-out:first-child:has(> .tv-out-title)",
  notebook: ".tv-cell > .tv-out:first-child:has(> .tv-out-title)",
  edit: ":scope > .tv-kv",
  apply_patch: ":scope > .tv-kv",
  write: ":scope > .tv-out:has(> .tv-pre:not(.tv-pre--wrap)):not(:has(> .tv-out-title))",
  browser: ":scope > .tv-out:has(> .tv-pre:not(.tv-pre--wrap))",
  puppeteer: ":scope > .tv-out:has(> .tv-pre:not(.tv-pre--wrap))",
  ast_edit: ":scope > .tv-cells",
  retain: ":scope > .tv-list",
  yield: ":scope > .tv-out:has(> .tv-pre:not(.tv-pre--wrap))",
};

const INPUT_TITLES: Record<string, RegExp> = {
  edit: /^input$/,
  apply_patch: /^input$/,
  ast_grep: /^pattern(?: \d+)?$/,
  debug: /^(?:expression|arguments)$/,
  github: /^body$/,
  lsp: /^payload$/,
  recall: /^query$/,
  reflect: /^(?:query|context)$/,
};

const INPUT_ROWS: Record<string, readonly string[]> = {
  fetch: ["url", "method", "raw", "timeout"],
  ast_grep: ["path", "paths"],
  lsp: ["action", "file", "line", "symbol", "query", "new name", "apply", "timeout", "payload"],
  web_search: ["query"],
};

/** What a per-tool input rule reads and marks while classifying one native view. */
interface InputContext {
  // The native view's body element.
  readonly body: HTMLElement;
  // The invocation arguments.
  readonly values: Record<string, unknown>;
  // The result details.
  readonly details: Record<string, unknown>;
  // The nodes classified as input so far.
  readonly inputs: Set<HTMLElement>;
  // Marks every body node matching a selector as input.
  readonly add: (selector: string) => void;
}

/**
 * Classifies a tool's input-only nodes into the context's input set.
 */
type InputRule = (context: InputContext) => void;

/**
 * Marks a metadata key and its value cell as input.
 *
 * @param key the key element of a native key-value row
 * @param inputs the set collecting input nodes
 */
function addKeyValueRow(key: Element, inputs: Set<HTMLElement>): void {
  inputs.add(key as HTMLElement);
  if (key.nextElementSibling) {
    inputs.add(key.nextElementSibling as HTMLElement);
  }
}

/**
 * Hides native pattern, scope and path rows; these groups contain only input, result groups use separate siblings.
 *
 * @param context the tool's body, arguments, details and input set
 */
const searchInput: InputRule = (context) => {
  const { add } = context;
  add(
    ":scope > div > .tv-pattern, :scope > div:has(> .tv-pattern) > .tv-muted, :scope > div:has(> .tv-pattern) > .tv-path",
  );
};

/**
 * Hides the leading path list when several paths were supplied.
 *
 * @param context the tool's body, arguments, details and input set
 */
const astEditInput: InputRule = (context) => {
  const { values, add } = context;
  if (Array.isArray(values.paths) && values.paths.length > 1) {
    add(":scope > .tv-list:first-child");
  }
};

/**
 * Hides the leading key-value group and the changes/input lists.
 *
 * @param context the tool's body, arguments, details and input set
 */
const generateImageInput: InputRule = (context) => {
  const { body, inputs, add } = context;
  add(":scope > .tv-kv:first-child");
  body.querySelectorAll<HTMLElement>(":scope > .tv-list").forEach((list) => {
    if (["changes", "input"].includes(list.querySelector(".tv-row-key")?.textContent ?? "")) {
      inputs.add(list);
    }
  });
};

/**
 * Hides the leading key-value group when any field besides op/body/i was supplied.
 *
 * @param context the tool's body, arguments, details and input set
 */
const githubInput: InputRule = (context) => {
  const { values, add } = context;
  const supplied = Object.entries(values).some(
    ([key, value]) => key !== "op" && key !== "body" && key !== "i" && value != null,
  );
  if (supplied) {
    add(":scope > .tv-kv:first-child");
  }
};

/**
 * Hides the leading key-value group when its key names a supplied argument.
 *
 * @param context the tool's body, arguments, details and input set
 */
const debugInput: InputRule = (context) => {
  const { body, values, inputs } = context;
  const first = body.querySelector<HTMLElement>(":scope > .tv-kv:first-child");
  const key = first
    ?.querySelector(".tv-kv-key")
    ?.textContent?.replaceAll(" ", "_")
    .replace(/_ref$/, "_reference");
  if (first && key && values[key] != null) {
    inputs.add(first);
  }
};

/**
 * Hides the leading note when the report text was supplied.
 *
 * @param context the tool's body, arguments, details and input set
 */
const reportToolIssueInput: InputRule = (context) => {
  const { values, add } = context;
  if (typeof values.report === "string") {
    add(":scope > .tv-note:first-child");
  }
};

/**
 * Hides context echoed from the arguments; resolve views can also expose context returned by the tool.
 *
 * @param context the tool's body, arguments, details and input set
 */
const resolveInput: InputRule = (context) => {
  const { body, values, details, inputs, add } = context;
  if (values.reason != null && (details.reason == null || details.reason === values.reason)) {
    add(":scope > .tv-note");
  }
  body.querySelectorAll<HTMLElement>(":scope > .tv-kv > .tv-kv-key").forEach((key) => {
    if (
      key.textContent === "plan" &&
      values.planFilePath != null &&
      (details.planFilePath == null || details.planFilePath === values.planFilePath)
    ) {
      addKeyValueRow(key, inputs);
    }
  });
  if (isRecord(values.extra) && Object.keys(values.extra).length > 0) {
    const groups = body.querySelectorAll<HTMLElement>(":scope > .tv-kv");
    const extra = groups.item(groups.length - 1);
    if (extra) {
      inputs.add(extra);
    }
  }
};

const INPUT_RULES: Record<string, InputRule> = {
  grep: searchInput,
  search: searchInput,
  ast_edit: astEditInput,
  generate_image: generateImageInput,
  github: githubInput,
  debug: debugInput,
  report_tool_issue: reportToolIssueInput,
  resolve: resolveInput,
  reject: resolveInput,
  propose: resolveInput,
};

/**
 * Reports whether a result row repeats an argument already shown in IN.
 *
 * @param name the effective tool name
 * @param label the row's key text
 * @param key the row's key element
 * @param values the invocation arguments
 * @param details the result details
 * @returns whether the row duplicates an input
 */
function repeatsInput(
  name: string,
  label: string,
  key: Element,
  values: Record<string, unknown>,
  details: Record<string, unknown>,
): boolean {
  const repeatedGoal =
    name === "goal" &&
    ((label === "op" && values.op != null && (details.op == null || details.op === values.op)) ||
      (label === "objective" &&
        values.objective != null &&
        key.nextElementSibling?.textContent === values.objective) ||
      (label === "budget" && values.token_budget != null));
  const repeatedPath =
    name === "read" &&
    label === "resolved" &&
    details.resolvedPath === (values.path ?? values.file_path);
  return Boolean(INPUT_ROWS[name]?.includes(label) || repeatedGoal || repeatedPath);
}

/**
 * Hides native invocation decorations already presented in IN, retaining original result nodes.
 *
 * @param element the mounted native tool view
 * @param name the invoked tool name
 * @param args the original invocation arguments
 * @param result the normalized tool result
 */
export function hideToolInputs(
  element: HTMLElement,
  name: string,
  args: unknown,
  result: unknown,
): void {
  // Rows that repeat an argument already shown in IN are hidden.
  const values = isRecord(args) ? args : {};
  const details = isRecord(result) && isRecord(result.details) ? result.details : {};
  const body = element.querySelector<HTMLElement>(".tv-body");
  if (!body) {
    return;
  }

  // Recompute after native rerenders, including transitions from invocation options to outcome badges.
  const inputs = new Set<HTMLElement>();
  const add = (selector: string) => {
    body.querySelectorAll<HTMLElement>(selector).forEach((node) => inputs.add(node));
  };
  const sections = INPUT_SECTIONS[name];
  if (sections) {
    add(sections);
  }
  body.querySelectorAll<HTMLElement>(":scope > .tv-out > .tv-out-title").forEach((title) => {
    if (
      (title.textContent === "args" || INPUT_TITLES[name]?.test(title.textContent ?? "")) &&
      title.parentElement
    ) {
      inputs.add(title.parentElement);
    }
  });

  // Mixed result rows keep their output-only fields, rather than hiding a whole metadata group.
  body.querySelectorAll<HTMLElement>(".tv-kv-key").forEach((key) => {
    if (repeatsInput(name, key.textContent ?? "", key, values, details)) {
      addKeyValueRow(key, inputs);
    }
  });

  // Apply the tool's own rule for input-only groups.
  INPUT_RULES[name]?.({ body, values, details, inputs, add });

  // Empty native metadata groups should not leave blank rows after their input fields move.
  body.querySelectorAll<HTMLElement>(".tv-kv").forEach((group) => {
    if (Array.from(group.children).every((child) => inputs.has(child as HTMLElement))) {
      inputs.add(group);
    }
  });

  // Mark only decorations, never matching text inside a tool's actual output.
  element.querySelectorAll<HTMLElement>("[data-omp-input]").forEach((node) => {
    if (!inputs.has(node)) {
      delete node.dataset.ompInput;
    }
  });
  inputs.forEach((node) => {
    node.dataset.ompInput = "";
  });
}

/**
 * Copies the compact native input without expanding arguments or including an Edit patch.
 *
 * @param element the mounted native tool view
 * @param name the invoked tool name
 * @param args the original arguments used to list every Edit target
 * @returns the command, evaluated code, or native input summary
 */
export function toolInputPreview(element: HTMLElement, name: string, args?: unknown): HTMLElement {
  // Commands and evaluated code keep their complete input instead of a shortened heading.
  const preview = element.ownerDocument.createElement("span");
  const cells = ["eval", "js", "python", "notebook"].includes(name)
    ? element.querySelectorAll<HTMLElement>(".tv-cell > .tv-out:first-child > .tv-pre")
    : [];
  const summary =
    element.querySelector(".tv-body > .tv-cmd .tv-cmd-text") ?? element.querySelector(".tv-sum");
  if (cells.length > 0) {
    cells.forEach((cell, index) => {
      const code = cell.cloneNode(true) as HTMLElement;
      code.className = "omp-tool-eval-code";
      if (index < cells.length - 1) {
        code.append("\n");
      }
      preview.append(code);
    });
  } else if (name === "edit" || name === "apply_patch") {
    const values = isRecord(args) ? args : {};
    const patch = values.input ?? values._input;
    const paths = new Set<string>();
    if (typeof patch === "string") {
      // omp's apply_patch parser accepts a heredoc wrapper that its path reader does not, so drop it first.
      const lines = patch.trim().split("\n");
      const wrapped =
        lines.length >= 2 &&
        ["<<EOF", "<<'EOF'", '<<"EOF"'].includes(lines[0]!.trim()) &&
        lines.at(-1)!.trim() === "EOF";
      // The parser trims the marker line too, so an indented "*** Begin Patch" still opens the patch.
      const unwrapped = wrapped ? lines.slice(1, -1).join("\n").trimStart() : patch;
      // omp's own reader covers the sloppy and apply_patch dialects; hashline headers are read here.
      for (const path of patchInputPaths(unwrapped)) {
        paths.add(path);
      }
      if (paths.size === 0) {
        for (const line of patch.split("\n")) {
          const header = /^\s*\[(.+)\]\s*$/.exec(line);
          if (header?.[1]) {
            paths.add(header[1].replace(/#[0-9a-fA-F]{4}$/, "").replace(/^(["'])(.*)\1$/, "$2"));
          }
        }
      }
    }
    if (paths.size === 0) {
      const path = values.file_path ?? values.path;
      if (typeof path === "string") {
        paths.add(path);
      } else if (Array.isArray(values.edits)) {
        for (const edit of values.edits) {
          if (isRecord(edit) && typeof edit.path === "string") {
            paths.add(edit.path);
          }
        }
      }
    }
    if (paths.size > 0) {
      preview.textContent = Array.from(paths).join("\n");
    } else {
      const path = summary?.querySelector(".tv-path");
      if (path) {
        preview.append(path.cloneNode(true));
      }
    }
  } else if (summary) {
    preview.append(summary.cloneNode(true));
  }

  // Every chip has one metadata row above the content, rather than living inside the summary.
  preview.querySelectorAll(".tv-badge, .tv-badges").forEach((badge) => badge.remove());
  return preview;
}

/**
 * Collects omp's summary chips and the chips of its body rows into the heading's one chip row.
 *
 * @param element the mounted native tool view
 * @param target the heading's chip row
 */
export function relocateToolSummary(element: HTMLElement, target: HTMLElement): void {
  // The native heading names the tool whose chips are collected.
  const name = element.querySelector(".tv-name")?.textContent ?? "";

  // The body's chip rows move to the heading as a whole, so the native body no longer shows them.
  const groups = Array.from(
    element.querySelectorAll<HTMLElement>(
      ".tv-body > .tv-badges, .tv-body > div:has(> .tv-pattern)",
    ),
  );
  groups.forEach((group) => {
    group.dataset.ompOutputMetadata = "";
  });

  // A key/value row whose value is only chips, such as a status, is metadata too: its chips move
  // and the whole row hides. Chips beside other content, like a file's operation, stay in place.
  element.querySelectorAll<HTMLElement>(".tv-body .tv-kv-val").forEach((value) => {
    const onlyChips =
      value.children.length > 0 &&
      Array.from(value.childNodes).every((node) =>
        node.nodeType === node.ELEMENT_NODE
          ? (node as Element).classList.contains("tv-badge")
          : !node.textContent?.trim(),
      );
    const key = value.previousElementSibling as HTMLElement | null;
    if (onlyChips && key) {
      groups.push(value);
      value.dataset.ompOutputMetadata = "";
      key.dataset.ompOutputMetadata = "";
    }
  });

  // IN already lists every edited file, so the summary's "+N more" chip is dropped.
  const summary = Array.from(element.querySelectorAll<HTMLElement>(".tv-sum .tv-badge")).filter(
    (badge) =>
      !(name === "edit" || name === "apply_patch") || !/^\+\d+ more$/.test(badge.textContent ?? ""),
  );
  const body = groups.flatMap((group) =>
    Array.from(group.querySelectorAll<HTMLElement>(".tv-badge")),
  );

  // Copy each chip once; wrapper chips only group inner chips, so only the inner ones are copied.
  const row = target.ownerDocument.createElement("span");
  const seen = new Set<string>();
  for (const badge of [...summary, ...body]) {
    const text = badge.textContent ?? "";
    if (!badge.querySelector(".tv-badge") && !seen.has(text)) {
      const chip = badge.cloneNode(true) as HTMLElement;
      // A copied button has no handler, so it stays out of the tab order.
      if (chip.localName === "button") {
        chip.tabIndex = -1;
      }
      row.append("\n", chip);
      seen.add(text);
    }
  }

  // Replace the row only when it changed, so an unchanged rerender leaves the DOM alone.
  if (!target.firstChild?.isEqualNode(row)) {
    target.replaceChildren(row);
  }
  target.hidden = row.childNodes.length === 0;
}
