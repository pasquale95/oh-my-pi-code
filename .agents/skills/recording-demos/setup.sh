#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

# Builds the extension and opens it in an isolated VS Code on the pie shop project.
# Run from the repository root. Everything lives in /Users/Shared/omp-demo; your own VS Code is not touched.
# It is not in /tmp because that is a link on macOS, which Podman's machine cannot follow.
# DEMO=2 makes a second demo in /Users/Shared/omp-demo-2, to record two scenes at once.
set -euo pipefail
N=${DEMO:-1}
D=/Users/Shared/omp-demo; [ "$N" = 1 ] || D="$D-$N"
mkdir -p "$D"/{profile/User,ext,sessions,out,skills/pie-review,pie-shop,pristine/src,pristine/test}

# The demo project. recorder.js copies it over the open folder before each scene.
cat >"$D/pristine/package.json" <<'EOF'
{ "name": "pie-shop", "type": "module", "scripts": { "test": "bun test" } }
EOF
cat >"$D/pristine/src/slices.ts" <<'EOF'
/** Slices in one whole pie. */
export const SLICES_PER_PIE = 8;

/** Counts all the slices in a number of pies. */
export function totalSlices(pies: number): number {
  return pies * SLICES_PER_PIE;
}

/** Gives every guest the same number of slices. */
export function slicesPerGuest(pies: number, guests: number): number {
  return Math.floor(totalSlices(pies) / guests);
}

/** Counts the slices left for the baker. */
export function leftovers(pies: number, guests: number): number {
  return totalSlices(pies) % guests;
}
EOF
cat >"$D/pristine/src/oven.ts" <<'EOF'
/** Oven temperature in Celsius. */
export const OVEN_CELSIUS = 190;

/** Baking time in minutes for a number of pies. */
export function bakingMinutes(pies: number): number {
  return 40 + (pies - 1) * 5;
}
EOF
cat >"$D/pristine/src/menu.ts" <<'EOF'
export interface Pie {
  name: string;
  price: number;
}

export const menu: Pie[] = [
  { name: "Apple", price: 18 },
  { name: "Cherry", price: 20 },
  { name: "Pecan", price: 22 },
];

/** Finds the price of a pie by its name. */
export function priceOf(name: string): number | undefined {
  return menu.find((pie) => pie.name === name)?.price;
}
EOF
cat >"$D/pristine/test/slices.test.ts" <<'EOF'
import { expect, test } from "bun:test";
import { leftovers, slicesPerGuest } from "../src/slices";

test("3 pies give 8 guests 3 slices each", () => {
  expect(slicesPerGuest(3, 8)).toBe(3);
});

test("2 pies for 5 guests leave 1 slice", () => {
  expect(leftovers(2, 5)).toBe(1);
});
EOF
cat >"$D/pristine/test/oven.test.ts" <<'EOF'
import { expect, test } from "bun:test";
import { bakingMinutes } from "../src/oven";

test("one pie bakes for 40 minutes", () => {
  expect(bakingMinutes(1)).toBe(40);
});

test("each extra pie adds 5 minutes", () => {
  expect(bakingMinutes(3)).toBe(50);
});
EOF
cat >"$D/pristine/test/menu.test.ts" <<'EOF'
import { expect, test } from "bun:test";
import { priceOf } from "../src/menu";

test("an apple pie costs 18", () => {
  expect(priceOf("Apple")).toBe(18);
});

test("an unknown pie has no price", () => {
  expect(priceOf("Mud")).toBeUndefined();
});
EOF
rsync -a --delete "$D/pristine/" "$D/pie-shop/"

# The only skill the menus show, so your own stay private.
cat >"$D/skills/pie-review/SKILL.md" <<'EOF'
---
name: pie-review
description: Review a pie shop change for wrong slices, prices and baking times.
---

Read the file you are given. Reply with at most three short bullet points about mistakes in slices, prices or baking times. Do not edit anything.
EOF

# omp settings for the demo only. recorder.js rewrites the approval mode for each scene.
cat >"$D/omp.yml" <<'EOF'
tools:
  approvalMode: always-ask
advisor:
  enabled: false
EOF

# omp runs in a macOS sandbox, because a tool that runs without asking can reach any file, not only the
# project. It writes only to the demo folder and omp's own state, never to your omp settings, and in your
# home folder it reads only what omp and bun need. The network stays open for the model.
cat >"$D/omp.sb" <<EOF
(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath "$D") (subpath "$HOME/.omp") (subpath "/private/var/folders") (subpath "/dev"))
(deny file-write* (literal "$HOME/.omp/agent/config.yml"))
(deny file-read-data (subpath "$HOME"))
(allow file-read-data (subpath "$HOME/.omp") (subpath "$HOME/.local") (subpath "$HOME/.bun") (subpath "$HOME/.asdf") (literal "$HOME/.tool-versions"))
EOF
cat >"$D/omp" <<EOF
#!/bin/sh
# The sandbox hides your git settings, and git would stop with an error that names your home folder.
export GIT_CONFIG_GLOBAL=/dev/null
exec /usr/bin/sandbox-exec -f "$D/omp.sb" "$(command -v omp)" "\$@"
EOF
chmod +x "$D/omp"

# The VS Code profile: only the editor and the chat stay visible. Workspace Trust stays on.
cat >"$D/profile/User/settings.json" <<EOF
{
  "omp.cliPath": "$D/omp",
  "omp.additionalArgs": [
    "--config", "$D/omp.yml", "--session-dir", "$D/sessions",
    "--no-skills", "--skill", "$D/skills/pie-review", "--no-rules", "--no-context-files", "--no-extensions",
    "--model", "${DEMO_MODEL:-anthropic/claude-sonnet-5-6}", "--thinking", "low"
  ],
  "omp.container.runtime": "podman",
  "omp.container.image": "${DEMO_IMAGE:-localhost/oh-my-pi-code:19.3.0}",
  "omp.container.useHostCredentials": true,
  "omp.container.globalMounts": ["$D/omp.yml"],
  "terminal.integrated.profiles.osx": {
    "demo": {
      "path": "/bin/bash",
      "args": ["--noprofile", "--norc"],
      "env": { "PS1": "$ ", "BASH_SILENCE_DEPRECATION_WARNING": "1", "HISTFILE": "/dev/null" }
    }
  },
  "terminal.integrated.defaultProfile.osx": "demo",
  "terminal.integrated.shellIntegration.enabled": false,
  "terminal.integrated.initialHint": false,
  "terminal.integrated.fontSize": 11,
  "terminal.integrated.gpuAcceleration": "off",
  "omp.tips.enabled": false,
  "omp.statusLine.enabled": false,
  "workbench.sideBar.location": "right",
  "workbench.activityBar.location": "hidden",
  "workbench.statusBar.visible": false,
  "workbench.startupEditor": "none",
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "workbench.tips.enabled": false,
  "workbench.layoutControl.enabled": false,
  "workbench.editor.empty.hint": "hidden",
  "window.titleBarStyle": "native",
  "window.commandCenter": false,
  "window.restoreWindows": "none",
  "editor.minimap.enabled": false,
  "editor.lightbulb.enabled": "off",
  "editor.fontSize": 12,
  "editor.wordWrap": "on",
  "editor.wrappingIndent": "indent",
  "editor.scrollBeyondLastLine": false,
  "breadcrumbs.enabled": false,
  "chat.disableAIFeatures": true,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.ignoreRecommendations": true,
  "git.enabled": false,
  "editor.scrollbar.horizontal": "hidden",
  "editor.scrollbar.vertical": "hidden",
  "editor.overviewRulerBorder": false,
  "editor.hideCursorInOverviewRuler": true,
  "editor.renderLineHighlight": "none"
}
EOF

# The extension as it is in the working tree.
bun run package --out "$D/omp.vsix"
code --user-data-dir "$D/profile" --extensions-dir "$D/ext" --install-extension "$D/omp.vsix" --force

# The debug port lets recorder.js drive the window. VS Code keeps trusted folders in a store that all
# profiles share, so the demo gets its own and your list stays as it is.
code --user-data-dir "$D/profile" --extensions-dir "$D/ext" --shared-data-dir "$D/shared" --remote-debugging-port=$((9332 + N)) \
  --skip-release-notes --skip-welcome "$D/pie-shop" "$D/pie-shop/src/slices.ts"
