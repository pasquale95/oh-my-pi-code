// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Drives the demo VS Code through its debug port and captures a take. Import it from an eval JS cell.

// `DEMO=2` picks a second demo with its own folder and port, so two scenes can record at once.
const DEMO = Number(process.env.DEMO ?? 1);
const HOME = `/Users/Shared/omp-demo${DEMO === 1 ? "" : `-${DEMO}`}`;
const APP = `http://127.0.0.1:${9332 + DEMO}`;

/**
 * Builds the helpers both steps use. It runs next to the page, so it must not use anything from this file.
 *
 * @param page the VS Code window
 * @param wait pauses for a number of milliseconds
 * @returns the helpers
 */
function helpers(page, wait) {
  // The address of the chat frame changes after a reload, so look for a button only the chat has.
  const findChat = async () => {
    for (let i = 0; i < 40; i++) {
      for (const frame of page.frames()) {
        const found = await frame
          .evaluate(() => !!document.querySelector('button[aria-label="New session"]'))
          .catch(() => false);
        if (found) {
          return frame;
        }
      }
      await wait(250);
    }
    throw new Error("chat frame not found");
  };
  const command = async (name) => {
    await page.keyboard.press("F1");
    await wait(600);
    await page.keyboard.type(name);
    await wait(700);
    await page.keyboard.press("Enter");
    await wait(1000);
  };
  // Finds a control in the chat by its text, its label or a CSS selector; returns its box, or null.
  const box = (chat, name) =>
    chat.evaluate((name) => {
      const visible = (e) => e.getClientRects().length > 0;
      const matches = (e) => e.innerText?.trim() === name || e.ariaLabel === name;
      const button = /^[.#[]/.test(name)
        ? [...document.querySelectorAll(name)].find(visible)
        : [...document.querySelectorAll("button, [role], input, textarea")]
            .filter(visible)
            .find(matches);
      const r = button?.getBoundingClientRect();

      return r ? [r.x, r.y, r.width, r.height] : null;
    }, name);
  const setFrame = async () => {
    const cdp = await page.createCDPSession();
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 800,
      height: 520,
      deviceScaleFactor: 4,
      mobile: false,
    });
    await wait(1000);

    return cdp;
  };

  return { findChat, command, box, setFrame };
}

/**
 * Starts a clean, named session with the editor at the top of the file and the chat at half width.
 *
 * @param browser the eval browser object
 * @param options what the scene starts from
 * @param options.title what the session is about; naming it first keeps the rename card out of the clip
 * @param options.approvals `yolo` runs tools without asking, for scenes that edit or run something
 * @param options.split where the chat starts; a scene about long dock labels gives the chat more room
 * @param options.wide the chat fills the whole window, without an editor; for panes and tabs
 * @param options.container the scene runs in a container, whose omp can be older: it gets no `--skill`, which it may not know, and a title model it can use
 * @returns the tab to pass to `take`
 */
export async function prepare(
  browser,
  {
    title = "Check the pies",
    approvals = "always-ask",
    split = 385,
    wide = false,
    container = false,
  } = {},
) {
  // The reload below restarts omp, which then reads this file.
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  execFileSync("rsync", ["-a", "--delete", `${HOME}/pristine/`, `${HOME}/pie-shop/`]);
  writeFileSync(
    `${HOME}/omp.yml`,
    `tools:\n  approvalMode: ${approvals}\nadvisor:\n  enabled: false\n${
      container ? "modelRoles:\n  tiny: anthropic/claude-haiku-4-5\n" : ""
    }`,
  );
  const settingsFile = `${HOME}/profile/User/settings.json`;
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  const args = settings["omp.additionalArgs"];
  if (args.includes("--skill")) {
    args.splice(args.indexOf("--skill"), 2);
  }
  if (!container) {
    args.push("--skill", `${HOME}/skills/pie-review`);
  }
  writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  // No menu or command palette entry can move a webview view, so a key of the demo profile does.
  writeFileSync(
    `${HOME}/profile/User/keybindings.json`,
    JSON.stringify([
      {
        key: "ctrl+alt+shift+f9",
        command: "vscode.moveViews",
        args: { viewIds: ["omp.chat"], destinationId: "workbench.panel.chat" },
      },
    ]),
  );
  const open = () =>
    browser.open({ name: `demo${Date.now()}`, app: APP, target: "workbench.html" });
  let tab = await open();
  await tab.run(
    async ({ page, wait }, source, title, wide) => {
      const h = new Function(`return ${source}`)()(page, wait);
      if (await page.evaluate(() => document.body.innerText.includes("Restricted Mode"))) {
        throw new Error("trust the pie shop folder first: Manage, then Trust");
      }
      // The secondary side bar's width, and whether the chat is in it, as a wide scene leaves it.
      const side = () =>
        page.evaluate(() => {
          const part = document.querySelector(".part.auxiliarybar");
          const width = part?.getBoundingClientRect().width ?? 0;

          return [width, width > 0 && part.innerText.includes("Oh My Pi Code")];
        });
      const [width, moved] = await side();
      if (moved) {
        if (width > 700) {
          await h.command("View: Toggle Maximized Secondary Side Bar");
        }
        await h.command("View: Reset View Locations");
        // The moved chat loads again, and drops what is typed while it does.
        await wait(3000);
      }
      if ((await side())[0]) {
        await h.command("View: Toggle Secondary Side Bar Visibility");
      }
      // A terminal of an earlier take would come back with the reload.
      if (await page.evaluate(() => document.querySelector(".part.panel")?.clientHeight > 0)) {
        await h.command("Terminal: Kill All Terminals");
      }
      await h.command("View: Close All Editors");
      if (!wide) {
        await page.keyboard.down("Meta");
        await page.keyboard.press("p");
        await page.keyboard.up("Meta");
        await wait(500);
        await page.keyboard.type("slices.ts");
        await wait(900);
        await page.keyboard.press("Enter");
        await wait(900);
        await page.keyboard.down("Meta");
        await page.keyboard.press("ArrowUp");
        await page.keyboard.up("Meta");
      }
      await h.command("Focus Chat Input");
      const chat = await h.findChat();
      await wait(2000);
      // Panes and tabs of an earlier take outlive the reload. Stop their agents first, because
      // closing a working one asks in a dialog.
      for (let i = 0; i < 8; i++) {
        const panes = await chat.evaluate(() => document.querySelectorAll(".omp-pane").length);
        if (panes < 2) {
          break;
        }
        await chat.evaluate(() =>
          document
            .querySelectorAll('[aria-label="Remove from queue"], [aria-label="Stop generating"]')
            .forEach((button) => button.click()),
        );
        await wait(2000);
        await h.command("Oh My Pi Code: Close Tab");
      }
      const press = async (name) => {
        if (await h.box(chat, name)) {
          await chat.click(`button[aria-label="${name}"]`);
          await wait(2000);
        }
      };
      await press("Remove from queue");
      await press("Stop generating");
      // A new session keeps Fast from the one before it.
      await page.keyboard.type("/fast off", { delay: 20 });
      await page.keyboard.press("Enter");
      await wait(1500);
      await press("New session");
      await h.command("Focus Chat Input");
      await page.keyboard.type(`/rename ${title}`, { delay: 20 });
      await wait(500);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Enter");
      await wait(3000);
      if (wide) {
        for (const key of ["Control", "Alt", "Shift"]) {
          await page.keyboard.down(key);
        }
        await page.keyboard.press("F9");
        for (const key of ["Shift", "Alt", "Control"]) {
          await page.keyboard.up(key);
        }
        await wait(1500);
        await h.command("View: Toggle Maximized Secondary Side Bar");
      }
      // A reload drops the rename card but keeps the name.
      await h.command("Developer: Reload Window").catch(() => {});
    },
    { args: [helpers.toString(), title, wide], timeout: 90 },
  );
  await browser.close({ name: tab.name });
  await new Promise((resolve) => setTimeout(resolve, 7000));

  tab = await open();
  await tab.run(
    async ({ page, wait }, source, split, wide) => {
      const h = new Function(`return ${source}`)()(page, wait);
      await h.findChat();
      await h.setFrame();
      if (wide) {
        return;
      }
      const x = await page.evaluate(() => {
        const r = document.querySelector(".primary-sidebar-sash").getBoundingClientRect();

        return r.x + r.width / 2;
      });
      if (Math.abs(x - split) > 3) {
        await page.mouse.move(x, 260);
        await wait(400);
        await page.mouse.down();
        await page.mouse.move(split, 260, { steps: 15 });
        await page.mouse.up();
        // The divider stays highlighted while the mouse is on it.
        await page.mouse.move(250, 498);
      }
    },
    { args: [helpers.toString(), split, wide], timeout: 40 },
  );

  return tab;
}

/**
 * Records one take: numbered JPEG frames and a `log.json` that compose.py reads.
 *
 * @param tab the tab from `prepare`
 * @param name the clip; its folder in the demo's `out` is emptied first
 * @param scene plays the beats with the helpers it receives; it must not use outside variables
 * @returns when the take is saved
 */
export async function take(tab, name, scene) {
  await tab.run(
    async ({ page, wait }, home, name, source, scene) => {
      const dir = `${home}/out/${name}`;
      const fs = await import("node:fs");
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const h = new Function(`return ${source}`)()(page, wait);
      const cdp = await h.setFrame();
      const chat = await h.findChat();
      const origin = await page.evaluate(() => {
        const r = [...document.querySelectorAll("iframe")]
          .map((i) => i.getBoundingClientRect())
          .find((r) => r.width > 100);

        return [r.x, r.y];
      });
      await h.command("Focus Chat Input");

      const start = performance.now();
      const now = () => performance.now() - start;
      const frames = [];
      const ev = [];
      let on = true;
      let hold = false;
      let idle = true;
      const capture = (async () => {
        while (on) {
          if (hold) {
            idle = true;
            await wait(5);
            continue;
          }
          idle = false;
          const t = now();
          const shot = await cdp.send("Page.captureScreenshot", {
            format: "jpeg",
            quality: 96,
            optimizeForSpeed: true,
          });
          const name = `${String(frames.length).padStart(4, "0")}.jpg`;
          fs.writeFileSync(`${dir}/${name}`, Buffer.from(shot.data, "base64"));
          frames.push([Math.round((t + now()) / 2), name]);
        }
      })();

      // `offset` places a mark earlier or later than now.
      const mark = (name, offset = 0, ...rest) =>
        ev.push([Math.round(now() + offset), name, ...rest]);
      let pos = [250, 498];
      mark("move", 0, ...pos);
      // The cursor is drawn by compose.py, so a glide only logs its path.
      const glide = async (x, y, ms = 700) => {
        const [a, b] = pos;
        const s = now();
        for (let u = 0; u < 1;) {
          u = Math.min(1, (now() - s) / ms);
          const k = u * u * (3 - 2 * u);
          mark("move", 0, a + (x - a) * k, b + (y - b) * k);
          await wait(16);
        }
        pos = [x, y];
      };
      const locate = async (name) => {
        const b = await h.box(chat, name);

        return b && [b[0] + origin[0], b[1] + origin[1], b[2], b[3]];
      };
      const until = async (name, there = true, ms = 30000) => {
        for (const s = now(); !!(await locate(name)) !== there; await wait(50)) {
          if (now() - s > ms) {
            throw new Error(`"${name}" did not ${there ? "appear" : "go away"}`);
          }
        }
      };
      // Pointer positions are halved while a screenshot is taken, so capture stops for real input.
      const still = async (input) => {
        hold = true;
        while (!idle) {
          await wait(5);
        }
        await wait(60);
        try {
          await input();
        } finally {
          hold = false;
        }
      };
      // Clicks a control in the chat, or a position in the window given as [x, y].
      const click = async (target) => {
        const aim = async () => {
          const b = Array.isArray(target) ? [...target, 0, 0] : await locate(target);
          if (!b) {
            throw new Error(`"${target}" is not on screen`);
          }

          return [b[0] + b[2] / 2 + (b[2] && 6), b[1] + b[3] / 2 + (b[3] && 3)];
        };
        await glide(...(await aim()));
        await wait(350);
        // A running turn can move the control while the cursor travels.
        const [x, y] = await aim();
        if (Math.hypot(x - pos[0], y - pos[1]) > 3) {
          await glide(x, y, 150);
        }
        await still(async () => {
          mark("press");
          await page.mouse.click(x, y, { delay: 90 });
          mark("release");
        });
      };
      const type = (text, delay = 65) => page.keyboard.type(text, { delay });
      const key = async (name, modifier) => {
        if (modifier) {
          await page.keyboard.down(modifier);
        }
        await page.keyboard.press(name);
        if (modifier) {
          await page.keyboard.up(modifier);
        }
      };
      // Waits for the running turn to end.
      const done = async () => {
        await until("Stop generating", true, 5000).catch(() => {});
        await until("Stop generating", false, 90000);
      };
      // Drops everything up to now, so a scene can prepare its start state.
      const begin = () => {
        ev.push([0, "cutStart"], [Math.round(now()), "cutEnd"]);
      };
      try {
        await wait(500);
        await new Function(`return ${scene}`)()({
          page,
          chat,
          wait,
          mark,
          glide,
          locate,
          until,
          still,
          click,
          type,
          key,
          done,
          begin,
          command: h.command,
          shop: `${home}/pie-shop`,
        });
        mark("end");
      } finally {
        on = false;
        await capture;
        fs.writeFileSync(`${dir}/log.json`, JSON.stringify({ frames, ev }));
      }
    },
    { args: [HOME, name, helpers.toString(), scene.toString()], timeout: 240 },
  );
}
