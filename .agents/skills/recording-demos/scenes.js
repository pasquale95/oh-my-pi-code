// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// Examples: how each clip was made, in the UI of its day. Copy from them, and check every label,
// selector and position against the current UI before you record.
//
// One entry for each clip, named like its video. recorder.js runs `play` next to the page, so a scene
// uses only the helpers it receives. Positions are CSS pixels in the 800 x 520 window.

/** The clips and what each one needs: `gif` names the README GIF, `options` go to `prepare`. */
export const scenes = {
  tabs: {
    options: { wide: true, title: "Check the baking time" },
    play: async ({ wait, mark, type, key, until, click, done, glide, begin }) => {
      await type("How long does one pie bake?", 5);
      await key("Enter");
      await done();
      await wait(2500);
      await glide(400, 330, 1);
      begin();
      await wait(500);
      await click('[aria-label="New tab"]');
      await wait(900);
      await type("How many pies are on the menu?", 40);
      await wait(350);
      await key("Enter");
      await wait(500);
      mark("cutStart");
      await done();
      await wait(2000);
      mark("cutEnd", -300);
      await wait(1300);
      await click(".omp-tab:nth-child(1) .omp-tab-main");
      await glide(400, 330, 600);
      await wait(2500);
    },
  },

  "branch-tree": {
    gif: "session-tree",
    options: { approvals: "yolo", title: "Round the slices", split: 300 },
    play: async ({ chat, wait, mark, type, key, until, click, done, glide, begin }) => {
      await type("Round slicesPerGuest up", 5);
      await key("Enter");
      await done();
      await wait(2500);
      begin();
      await wait(400);
      await type("/branch", 80);
      await wait(400);
      await key("Enter");
      await wait(300);
      await key("Enter");
      await until(".omp-session-tree-row");
      await wait(900);
      await click(".omp-session-tree-row");
      await until(".omp-session-tree-popover", false);
      await wait(900);
      await key("ArrowDown", "Meta");
      for (let i = 0; i < 2; i++) {
        await key("Backspace");
        await wait(150);
      }
      await type("down", 120);
      await wait(700);
      await key("Enter");
      await wait(500);
      mark("cutStart");
      await done();
      await wait(2000);
      mark("cutEnd", -300);
      await wait(1200);
      await type("/tree", 80);
      await wait(400);
      await key("Enter");
      await wait(400);
      await key("Enter");
      await until(".omp-session-tree-row");
      await wait(1500);
      // The first branch is the one left behind, named by the message or the answer it holds.
      const rows = await chat.evaluate(() =>
        [...document.querySelectorAll(".omp-session-tree-row")].map((row) => ({
          id: row.id,
          text: row.innerText.replace(/\s+/g, " "),
          off: row.dataset.activePath === "false" && row.ariaDisabled !== "true",
        })),
      );
      const first = rows.find((row) => row.off);
      if (!first) {
        throw new Error(`no earlier branch to pick: ${JSON.stringify(rows)}`);
      }
      await click(`[id="${first.id}"]`);
      await until(".omp-session-tree-popover", false);
      await glide(250, 498, 600);
      await wait(2500);
    },
  },

  panes: {
    gif: "split-panes",
    options: { wide: true, approvals: "yolo", title: "Add three pies" },
    play: async ({
      page,
      chat,
      wait,
      mark,
      type,
      key,
      until,
      click,
      glide,
      locate,
      still,
      begin,
    }) => {
      const DIVIDER = 399.5;
      // Picks a source file. Its test matches too, and either can come first in the list.
      const pick = async (name) => {
        await type(`@${name}`, 35);
        await until('[role="listbox"]');
        await wait(350);
        const isTest = await chat.evaluate(() =>
          document
            .querySelector('[role="option"][aria-selected="true"]')
            .innerText.includes("test"),
        );
        if (isTest) {
          await key("ArrowDown");
          await wait(250);
        }
        await key("Enter");
        await wait(200);
      };
      await glide(250, 385, 1);
      begin();
      await wait(300);
      await type("Add Peach 21, Plum 19 and Lemon 24 pies, test each one", 20);
      await wait(250);
      await key("Enter");
      const split = await locate('[aria-label="Split right"]');
      const at = [split[0] + split[2] / 2, split[1] + split[3] / 2];
      await glide(...at);
      await wait(200);
      // The pointer leaves in the same hold, so the new pane's button under it does not stay lit. It
      // must end inside the chat, under the message box, or the chat never learns that it left.
      const park = () => page.mouse.move(250, 510);
      await still(async () => {
        mark("press");
        await page.mouse.click(...at, { delay: 90 });
        mark("release");
        await park();
      });
      // Typing before the new pane's message box has the focus loses the first letters.
      const focused = () =>
        chat.evaluate(
          () =>
            document.hasFocus() &&
            document.activeElement.isContentEditable &&
            !!document.activeElement.closest(".omp-pane:nth-child(2)"),
        );
      for (let i = 0; !(await focused()); i++) {
        if (i > 100) {
          throw new Error("the new message box did not take the focus");
        }
        await wait(50);
      }
      await wait(450);
      await type("Review ", 30);
      await pick("oven");
      await type("and ", 30);
      await pick("slices");
      const draft = await chat.evaluate(
        () => document.querySelector(".omp-pane:nth-child(2) .omp-composer-input").textContent,
      );
      if (!draft.startsWith("Review")) {
        throw new Error(`the second prompt lost letters: ${draft}`);
      }
      await key("Enter");
      await glide(600, 250, 500);
      await until('.omp-pane:nth-child(2) [aria-label="Stop generating"]');
      await wait(1600);
      if (!(await locate('.omp-pane:nth-child(1) [aria-label="Stop generating"]'))) {
        throw new Error("the first agent finished too soon to show both working");
      }
      mark("cutStart");
      await until('[aria-label="Stop generating"]', false, 120000);
      // The second session names itself a moment after its first message.
      for (let i = 0; i < 200; i++) {
        const named = await chat.evaluate(
          () => !document.querySelector(".omp-pane:nth-child(2)").innerText.startsWith("Untitled"),
        );
        if (named) {
          break;
        }
        await wait(100);
      }
      // The answer is still being drawn after its turn ends.
      await wait(3500);
      // The new session names itself in a card, which must have scrolled out of the pane by now.
      const cardShows = await chat.evaluate(() => {
        const list = document.querySelector(".omp-pane:nth-child(2) .omp-transcript");
        const card = [...list.querySelectorAll("*")].find(
          (e) => !e.children.length && e.textContent.includes("Session renamed"),
        );

        return !!card && card.getBoundingClientRect().bottom > list.getBoundingClientRect().top;
      });
      if (cardShows) {
        throw new Error("the rename card is still on screen");
      }
      mark("cutEnd", -300);
      await click(".omp-pane:nth-child(1) .omp-composer-input");
      await wait(600);
      await click(".omp-pane:nth-child(2) .omp-composer-input");
      await wait(600);
      await glide(DIVIDER, 260, 600);
      await wait(200);
      // Real moves need the capture paused, so each step is cut out but for the frame that shows it.
      const drag = async (from, to) => {
        for (let i = 1; i <= 16; i++) {
          const u = i / 16;
          const x = from + (to - from) * u * u * (3 - 2 * u);
          mark("cutStart");
          await still(() => page.mouse.move(x, 260));
          await wait(120);
          mark("move", 0, x, 260);
          mark("cutEnd");
          await wait(40);
        }
      };
      await still(async () => {
        await page.mouse.move(DIVIDER, 260);
        await page.mouse.down();
        mark("press");
      });
      await drag(DIVIDER, 478);
      await wait(400);
      await drag(478, DIVIDER);
      await wait(150);
      await still(async () => {
        await page.mouse.up();
        mark("release");
        await park();
      });
      await glide(250, 385, 600);
      await wait(2000);
    },
  },

  "approve-tool": {
    gif: "approve-tool",
    play: async ({ wait, mark, type, key, until, click, glide }) => {
      await type("Run bun test");
      await wait(450);
      await key("Enter");
      mark("cutStart", 700);
      await until("Approve");
      mark("cutEnd", -250);
      mark("zoomIn", 350, 585, 247);
      await wait(1500);
      await click("Approve");
      await until("Approve", false);
      mark("zoomOut", 350);
      mark("cutStart", 1500);
      await glide(610, 338, 600);
      await until("Stop generating", false);
      mark("cutEnd", -900);
      await wait(2800);
    },
  },

  "ask-questions": {
    play: async ({ wait, mark, type, key, until, click, done, glide }) => {
      await type("Ask me the filling, size and crust of a new pie", 35);
      await wait(400);
      await key("Enter");
      mark("cutStart", 700);
      await until(".omp-ask-card");
      mark("cutEnd", -250);
      mark("zoomIn", 350, 590, 285);
      await wait(1500);
      // The form opens with an answer picked for each question, so pick another one twice.
      await click(".omp-ask-options .omp-ask-option:nth-child(2)");
      await wait(700);
      await click("Question 2");
      await wait(500);
      await click(".omp-ask-options .omp-ask-option:nth-child(3)");
      await wait(700);
      await click("Question 3");
      await wait(900);
      await click("Submit answers");
      mark("zoomOut", 400);
      mark("cutStart", 1800);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -900);
      await wait(2800);
    },
  },

  "send-message": {
    play: async ({ wait, mark, type, key, done }) => {
      await type("Explain what this project does and list its main folders.", 35);
      await wait(450);
      await key("Enter");
      mark("cutStart", 900);
      await done();
      mark("cutEnd", -2500);
      await wait(3000);
    },
  },

  "model-thinking": {
    gif: "model-picker",
    options: { split: 300 },
    play: async ({ wait, click, until, glide, key, begin }) => {
      // The first time, the list takes a while to load.
      await click(".omp-pill");
      await until(".omp-popover-row");
      await key("Escape");
      await click([250, 498]);
      await click([590, 420]);
      begin();
      await wait(100);
      // No zoom: the list and its slider are taller than a zoomed frame.
      await click(".omp-pill");
      await until(".omp-popover-row");
      await wait(1300);
      // From the current model, Sonnet 5.6, up to Opus 5.6.
      for (let i = 0; i < 6; i++) {
        await key("ArrowUp");
        await wait(170);
      }
      await wait(800);
      // From Low to High.
      for (let i = 0; i < 2; i++) {
        await key("ArrowRight");
        await wait(550);
      }
      await wait(700);
      await key("Enter");
      await until(".omp-model-popover:not([data-closing])", false);
      await wait(1300);
      await click(".omp-pill");
      await until(".omp-popover-row");
      await wait(500);
      await click('[role="switch"][aria-label="Auto"]');
      await wait(1200);
      // Escape would focus the control again, which shows its details over the result.
      await click([650, 440]);
      await glide(250, 498, 600);
      await wait(2300);
    },
  },

  modes: {
    play: async ({ wait, mark, click, until, key }) => {
      await click(".omp-mode-chip");
      mark("zoomIn", 0, 590, 335);
      await until(".omp-mode-toggle-popover");
      await wait(1300);
      await click("Advisor");
      await wait(900);
      await click("Fast");
      await until('[aria-label="Fast"][aria-checked="true"]');
      await wait(1000);
      await key("Escape");
      await wait(900);
      mark("zoomOut", 0);
      await wait(2500);
    },
  },

  "chat-triggers": {
    options: { split: 300 },
    play: async ({ chat, wait, mark, type, key, until, done, begin }) => {
      // The first time, the model list takes a while to load. Then it needs a moment to slide away.
      await type("$");
      await until('[role="listbox"]');
      await key("Escape");
      await key("Backspace");
      await wait(1000);
      begin();
      await wait(500);
      mark("zoomIn", 0, 550, 335);
      await type("/");
      await until('[role="listbox"]');
      await wait(900);
      await type("pie", 110);
      await wait(700);
      await key("Enter");
      await wait(500);
      await type(" @");
      await until('[role="listbox"]');
      await wait(700);
      await type("oven", 110);
      await wait(700);
      // The test matches too, and either can come first in the list.
      const isTest = await chat.evaluate(() =>
        document.querySelector('[role="option"][aria-selected="true"]').innerText.includes("test"),
      );
      if (isTest) {
        await key("ArrowDown");
        await wait(400);
      }
      await key("Enter");
      // The model list and its slider are taller than a zoomed frame.
      mark("zoomOut", 200);
      await wait(900);
      await type("$");
      await until('[role="listbox"]');
      await wait(700);
      await type("opus", 110);
      await wait(900);
      await key("Enter");
      await wait(900);
      await key("Enter");
      mark("cutStart", 1500);
      await done();
      mark("cutEnd", -900);
      await wait(2500);
    },
  },

  "slash-commands": {
    gif: "slash-commands",
    options: { split: 300 },
    play: async ({ wait, mark, type, key, until, done }) => {
      mark("zoomIn", 200, 550, 335);
      await type("/");
      await until('[role="listbox"]');
      await wait(1500);
      await type("pie", 140);
      await wait(1100);
      await key("Enter");
      await wait(600);
      await type(" src/oven.ts");
      await wait(600);
      await key("Enter");
      mark("zoomOut", 200);
      mark("cutStart", 1500);
      await done();
      mark("cutEnd", -1500);
      await wait(2800);
    },
  },

  "editor-context": {
    gif: "editor-context",
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, page, done }) => {
      await click([71, 369]);
      await page.keyboard.down("Shift");
      for (let i = 0; i < 5; i++) {
        await key("ArrowDown");
        await wait(90);
      }
      await key("End");
      await page.keyboard.up("Shift");
      await wait(800);
      await key("l", "Meta");
      mark("zoomIn", 200, 590, 400);
      await wait(1100);
      await type("is NaN for 0 guests. Fix it and test it in ", 45);
      await type("@slices.test", 80);
      await until('[role="listbox"]');
      await wait(700);
      await key("Enter");
      await wait(900);
      await key("Enter");
      mark("zoomOut", 200);
      mark("cutStart", 1500);
      await done();
      mark("cutEnd", -1500);
      await wait(2800);
    },
  },

  new: {
    play: async ({ wait, type, key, done, begin }) => {
      await type("How many slices are in 3 pies?", 10);
      await key("Enter");
      await done();
      await wait(1500);
      begin();
      await wait(900);
      await type("/new", 130);
      await wait(700);
      await key("Enter");
      await wait(500);
      await key("Enter");
      await wait(3500);
    },
  },

  // Start: the current session and four older ones, which the scene cannot make itself. Make them once:
  // 1. Add `title: { icons: boring }` to the demo's omp.yml, so names get no icon and prefix, set
  //    `approvalMode: yolo` there, and send /restart.
  // 2. For each row, start a new session, send /rename with the title, then the prompt:
  //      Fix the oven time      Make 0 pies bake 0 minutes in @src/oven.ts. Answer in one line.
  //      Price per slice        What does one slice of each pie in src/menu.ts cost?
  //      Test the menu          Add a test for the Cherry price in test/menu.test.ts
  //      Add a gluten-free pie  Add a gluten-free Lemon pie for 24 to src/menu.ts
  //    Only the first may mention the oven, because the search must leave one result.
  // 3. The list shows the age of each file and sorts by it. Set them with `touch -A` to 3 days, 1 day,
  //    5 hours and 1 hour ago, in the order above, and keep a copy of the four outside `sessions`.
  // For each take, between `prepare` and `take`: delete every session but the newest, which `prepare`
  // made, and copy the four back with `cp -pR`, which keeps their age.
  resume: {
    options: { title: "Plan next week", split: 300 },
    play: async ({ wait, mark, type, key, until, click, glide }) => {
      await type("/resume", 110);
      await wait(500);
      await key("Enter");
      await wait(400);
      await key("Enter");
      await until('.omp-session-popover [role="option"]');
      mark("zoomIn", 0, 550, 225);
      await wait(2200);
      await type("oven", 150);
      await wait(1400);
      await click('.omp-session-popover [role="option"]');
      await until(".omp-session-popover", false);
      mark("zoomOut", 200);
      await glide(250, 498, 600);
      await wait(2800);
    },
  },

  // Start: a chat made before begin(): a question about src/slices.ts, then the agent reads six seeded order
  // logs, which fills enough context that the drop shows, and answers a last short question.
  compact: {
    options: { title: "Plan next week", approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, begin, glide, chat, shop }) => {
      const fs = await import("node:fs");
      fs.mkdirSync(`${shop}/notes`, { recursive: true });
      for (let file = 1; file <= 6; file++) {
        // 300 lines are what one read shows.
        const rows = Array.from({ length: 300 }, (_, row) => {
          const pie = ["Apple", "Apple", "Cherry", "Pecan"][(row * 7 + file) % 4];

          return `order ${file}-${row + 1}: ${1 + (row % 4)} x ${pie} pie for ${4 + ((row * 3) % 20)} guests, pickup at the counter on Mill Lane, paid in cash, please add candles and a box`;
        });
        fs.writeFileSync(`${shop}/notes/orders-0${file}.txt`, rows.join("\n"));
      }
      for (const prompt of [
        "How does src/slices.ts split pies between guests? Two sentences.",
        "Use read on all 6 files in notes/, then say in one sentence which pie sells best",
        "Which pies do we sell? One sentence, without tools.",
      ]) {
        await type(prompt, 5);
        await key("Enter");
        await done();
      }
      await wait(1500);
      begin();
      await wait(400);
      mark("zoomIn", 0, 590, 300);
      await wait(600);
      await type("/compact soft", 80);
      await wait(500);
      // The first Enter takes the completion, the second sends.
      await key("Enter");
      await wait(400);
      await key("Enter");
      mark("cutStart", 1300);
      await until('[data-role="compaction"]', true, 120000);
      mark("cutEnd", -500);
      await wait(2000);
      await click('[data-role="compaction"] summary');
      mark("cutStart");
      await wait(300);
      // Opening keeps the end of the chat in view, so scroll up to the start of the summary, cut out.
      for (let i = 0; i < 100; i++) {
        const inView = await chat.evaluate(() => {
          const list = document.querySelector(".omp-transcript");
          const top = document
            .querySelector('[data-role="compaction"]')
            .getBoundingClientRect().top;
          if (top >= list.getBoundingClientRect().top || list.scrollTop === 0) {
            return true;
          }
          list.scrollBy(0, -24);

          return false;
        });
        if (inView) {
          break;
        }
        await wait(20);
      }
      mark("cutEnd");
      await wait(2600);
      mark("zoomOut");
      await glide(250, 498, 600);
      await wait(2200);
    },
  },

  // Start: a chat made before begin(): a finished fix in src/slices.ts with its test, then three seeded order
  // logs read, because omp hands off only a chat that is longer than the recent messages it keeps.
  handoff: {
    options: { title: "Plan next week", approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, begin, glide, chat, shop }) => {
      const fs = await import("node:fs");
      fs.mkdirSync(`${shop}/notes`, { recursive: true });
      for (let file = 1; file <= 3; file++) {
        // 300 lines are what one read shows.
        const rows = Array.from({ length: 300 }, (_, row) => {
          const pie = ["Apple", "Apple", "Cherry", "Pecan"][(row * 7 + file) % 4];

          return `order ${file}-${row + 1}: ${1 + (row % 4)} x ${pie} pie for ${4 + ((row * 3) % 20)} guests, pickup at the counter on Mill Lane, paid in cash, please add candles and a box`;
        });
        fs.writeFileSync(`${shop}/notes/orders-0${file}.txt`, rows.join("\n"));
      }
      for (const prompt of [
        "Make slicesPerGuest return 0 for 0 guests, add a test and run bun test",
        "Use read on all 3 files in notes/, then say in one sentence which pie sells best",
      ]) {
        await type(prompt, 5);
        await key("Enter");
        await done();
      }
      await wait(1500);
      begin();
      await wait(400);
      mark("zoomIn", 0, 590, 300);
      await wait(600);
      await type("/handoff", 100);
      await wait(500);
      // The first Enter takes the completion, the second sends.
      await key("Enter");
      await wait(400);
      await key("Enter");
      mark("cutStart", 1300);
      await until('[data-role="compaction"]', true, 90000);
      mark("cutEnd", -500);
      await wait(1800);
      await click('[data-role="compaction"] summary');
      mark("cutStart");
      await wait(300);
      // Opening keeps the end of the chat in view, so scroll up to the start of the document, cut out.
      for (let i = 0; i < 100; i++) {
        const inView = await chat.evaluate(() => {
          const list = document.querySelector(".omp-transcript");
          const top = document
            .querySelector('[data-role="compaction"]')
            .getBoundingClientRect().top;
          if (top >= list.getBoundingClientRect().top || list.scrollTop === 0) {
            return true;
          }
          list.scrollBy(0, -24);

          return false;
        });
        if (inView) {
          break;
        }
        await wait(20);
      }
      mark("cutEnd");
      await wait(2800);
      mark("zoomOut");
      await glide(250, 498, 600);
      await wait(2200);
    },
  },

  "agent-work": {
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, glide, chat }) => {
      await type("Read each file one by one, then run bun test", 35);
      await wait(400);
      await key("Enter");
      mark("cutStart", 900);
      await until(".omp-work-step");
      mark("cutEnd", -250);
      await wait(2200);
      mark("cutStart");
      await until(".omp-held-steps");
      mark("cutEnd", -300);
      await wait(900);
      mark("cutStart");
      await done();
      mark("cutEnd", -700);
      await wait(600);
      mark("zoomIn", 0, 590, 200);
      // Opening something keeps the end of the chat in view, so scroll up to what was opened.
      const showCounter = async () => {
        for (let i = 0; i < 80; i++) {
          const inView = await chat.evaluate(() => {
            const list = document.querySelector(".omp-transcript");
            const top = document.querySelector(".omp-held-steps").getBoundingClientRect().top;
            if (top - list.getBoundingClientRect().top > 10 || list.scrollTop === 0) {
              return true;
            }
            list.scrollBy(0, -10);

            return false;
          });
          if (inView) {
            break;
          }
          await wait(20);
        }
      };
      await showCounter();
      await wait(400);
      await click(".omp-held-steps");
      await wait(300);
      await showCounter();
      await wait(900);
      await click('[data-tool-name="read"] summary');
      await wait(200);
      await showCounter();
      await wait(1700);
      mark("zoomOut");
      await glide(250, 498, 600);
      await wait(2000);
    },
  },

  "queue-steer": {
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, glide }) => {
      await type("Explain every file in detail", 45);
      await wait(400);
      await key("Enter");
      mark("cutStart", 900);
      await until("Stop generating");
      await wait(2500);
      mark("cutEnd");
      mark("zoomIn", 0, 590, 400);
      await wait(500);
      await type("Run bun test", 60);
      await wait(300);
      await key("Enter");
      await until(".omp-queue-row");
      await wait(900);
      await type("Only explain oven.ts", 60);
      await wait(300);
      await key("Enter");
      await until(".omp-queue-row:nth-child(2)");
      await wait(900);
      await click(".omp-queue-row:nth-child(2) .omp-queue-steer");
      await wait(900);
      mark("zoomOut");
      mark("cutStart", 1500);
      await glide(250, 498, 600);
      await until(".omp-queue-row", false, 90000);
      await done();
      mark("cutEnd", -1800);
      await wait(2500);
    },
  },

  "plan-mode": {
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, glide }) => {
      await click(".omp-mode-chip");
      mark("zoomIn", 0, 590, 200);
      await until(".omp-mode-toggle-popover");
      await wait(700);
      await click("Plan");
      await until('[aria-label="Plan"][aria-checked="true"]');
      await wait(700);
      mark("zoomOut");
      // The switch keeps the focus, and a space typed there would turn Plan off again.
      await click(".omp-mode-chip");
      await until(".omp-mode-toggle-popover", false);
      await click([590, 436]);
      await type("Add a gluten-free Lemon pie for 24", 40);
      await wait(400);
      await key("Enter");
      mark("cutStart", 900);
      await until("Approve and execute", true, 150000);
      mark("cutEnd", -250);
      await wait(1300);
      await click("Open plan");
      await wait(1800);
      await click("Approve and execute");
      mark("cutStart", 1200);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -600);
      await wait(2500);
    },
  },

  loop: {
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, locate, begin, glide, shop }) => {
      // Three separate bugs, so the loop is still going when it is ended by hand.
      const fs = await import("node:fs");
      const change = (file, from, to) => {
        const path = `${shop}/src/${file}.ts`;
        fs.writeFileSync(path, fs.readFileSync(path, "utf8").replace(from, to));
      };
      change("slices", "% guests", "/ guests");
      change("oven", "* 5", "* 6");
      change("menu", "price: 18", "price: 17");
      await wait(1500);
      begin();
      await wait(400);
      await type("/loop 5 --until 'bun test' fix one failing test, then stop", 32);
      await wait(500);
      await key("Enter");
      await until(".omp-loop-chip");
      mark("zoomIn", 0, 590, 400);
      await wait(1500);
      const left = () =>
        locate('.omp-loop-chip[aria-label*="4/5"], .omp-loop-chip[aria-label*="4 "]');
      mark("cutStart");
      for (let i = 0; i < 1800 && !(await left()); i++) {
        await wait(50);
      }
      mark("cutEnd", -600);
      await wait(1300);
      await click(".omp-loop-chip");
      await until(".omp-loop-popover");
      await wait(1900);
      await click("End loop");
      await wait(1000);
      mark("zoomOut");
      await glide(250, 498, 600);
      await wait(2300);
    },
  },

  goal: {
    options: { approvals: "yolo", split: 300 },
    play: async ({ wait, mark, type, key, until, click, done, glide }) => {
      await type("/goal Every pie has a price test. Add one per turn", 32);
      await wait(500);
      await key("Enter");
      mark("cutStart", 900);
      await until(".omp-goal-chip");
      mark("cutEnd");
      mark("zoomIn", 0, 590, 400);
      await wait(1000);
      mark("cutStart");
      await until(".omp-goal-chip[data-needs-user]", true, 120000);
      mark("cutEnd", -1500);
      await wait(1300);
      await click(".omp-goal-chip");
      await until(".omp-goal-popover");
      await wait(1900);
      await click("Continue");
      mark("zoomOut", 700);
      mark("cutStart", 1800);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -1500);
      await wait(2800);
    },
  },

  btw: {
    play: async ({ wait, mark, type, key, until, click, done, begin, glide }) => {
      // The main agent is busy with a long answer while the side question runs.
      await type("Read every file in src and test", 5);
      await key("Enter");
      await done();
      await type("Explain each function in detail, with examples", 5);
      await key("Enter");
      await until("Stop generating");
      await wait(1500);
      begin();
      await wait(400);
      await type("/btw Is oven.ts in Celsius?", 45);
      await wait(400);
      await key("Enter");
      mark("cutStart", 900);
      await until("Stop the side question");
      await until("Stop the side question", false);
      mark("cutEnd", -500);
      await wait(1500);
      await type("And in Fahrenheit?", 50);
      await wait(300);
      await key("Enter");
      mark("cutStart", 900);
      await until("Stop the side question");
      await until("Stop the side question", false);
      mark("cutEnd", -500);
      await wait(1500);
      await click("Close side question");
      await wait(1000);
      await click(".omp-side-questions-trigger");
      await until(".omp-side-question-row");
      await wait(900);
      await click(".omp-side-question-row");
      await until("Close side question");
      await glide(250, 498, 600);
      await wait(2200);
    },
  },

  "btw-inject": {
    options: { approvals: "yolo" },
    play: async ({ wait, mark, type, key, until, click, done, begin, glide }) => {
      await type("Read src/oven.ts", 5);
      await key("Enter");
      await done();
      await wait(800);
      begin();
      await wait(400);
      await type("/btw Use Fahrenheit in oven.ts instead", 38);
      await wait(400);
      await key("Enter");
      mark("cutStart", 900);
      await until("Send to agent", true, 60000);
      mark("cutEnd", -500);
      mark("zoomIn", 0, 590, 335);
      await wait(2300);
      await click("Send to agent");
      mark("zoomOut", 200);
      mark("cutStart", 1800);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -1500);
      await wait(2800);
    },
  },

  subagents: {
    gif: "subagents",
    options: { approvals: "yolo", split: 270 },
    play: async ({ wait, mark, type, key, until, click, glide, locate, chat }) => {
      // Picks a source file. Its test matches too, and either can come first in the list.
      const pick = async (name) => {
        await type(`@${name}`, 60);
        await until('[role="listbox"]');
        await wait(400);
        const isTest = await chat.evaluate(() =>
          document
            .querySelector('[role="option"][aria-selected="true"]')
            .innerText.includes("test"),
        );
        if (isTest) {
          await key("ArrowDown");
          await wait(300);
        }
        await key("Enter");
        await wait(200);
      };
      await type("Start 3 subagents: count the pies, review ", 28);
      await pick("oven");
      await type("and review ", 28);
      await pick("slices");
      await wait(500);
      await key("Enter");
      mark("cutStart", 900);
      await until('[aria-label="3 active subagents"]', true, 60000);
      mark("cutEnd");
      await wait(500);
      await click('[aria-label$="active subagents"]');
      await until(".omp-subagents-popover");
      mark("zoomIn", 0, 540, 290);
      await wait(300);
      // The list opens on Active, which hides a helper as soon as it finishes. That also moves the
      // buttons, so a click can miss.
      await click(".omp-subagents-popover .omp-segment:nth-child(2)");
      await wait(150);
      if (!(await locate(".omp-segment:nth-child(2) input:checked"))) {
        await click(".omp-subagents-popover .omp-segment:nth-child(2)");
      }
      await wait(900);
      const working = '.omp-subagents-popover [data-status="running"]';
      await click((await locate(working)) ? working : ".omp-subagents-popover [data-subagent-id]");
      mark("zoomOut", 200);
      await until("Back to the main chat");
      await glide(250, 498, 600);
      await wait(1300);
      await click("Back to the main chat");
      await glide(250, 498, 600);
      await wait(1500);
    },
  },

  // Needs `stt.enabled` and a downloaded speech model in your own omp, microphone access for VS Code,
  // the speakers at about half volume and a quiet room: the Mac speaks the prompt and its microphone
  // hears it.
  dictation: {
    play: async ({ wait, mark, until, click, glide, done, begin }) => {
      const { execFile } = await import("node:child_process");
      // The first dictation loads the speech model, which takes a while.
      await click("Dictate");
      await until("Stop dictation", true, 90000);
      await wait(500);
      await click("Stop dictation");
      await until("Dictate", true, 30000);
      await glide(250, 498, 100);
      await wait(1500);

      begin();
      await wait(600);
      await click("Dictate");
      mark("zoomIn", 0, 590, 380);
      await until("Stop dictation", true, 30000);
      mark("cutStart", 700);
      await wait(500);
      // The voice needs about three seconds to start.
      mark("cutEnd", 2300);
      await new Promise((resolve) =>
        execFile("say", ["-v", "Samantha", "-r", "165", "How long do three pies bake?"], resolve),
      );
      await wait(900);
      await click("Stop dictation");
      await until("Send message", true, 30000);
      await wait(1500);
      await click("Send message");
      mark("zoomOut", 200);
      mark("cutStart", 900);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -1200);
      await wait(2800);
    },
  },

  // Needs a running Podman machine and an image with omp, named by DEMO_IMAGE in setup.sh. The
  // container uses the host login through the auth broker, so use only an image you trust.
  "container-mode": {
    options: { approvals: "yolo", container: true },
    play: async ({
      page,
      wait,
      mark,
      type,
      key,
      until,
      click,
      glide,
      locate,
      done,
      begin,
      command,
    }) => {
      const onHost = "Running on host. Click to run omp in a container";
      const inContainer = "Running in a container. Click to run omp on host";
      // The first start warns when the image's omp is older than the extension expects, once per
      // window. Start it once off camera, then go back to the host.
      if (await locate(onHost)) {
        await click(onHost);
        await until("Running in a container", true, 90000);
        await wait(3000);
      }
      await command("Notifications: Clear All Notifications");
      await click(inContainer);
      await until(onHost, true, 60000);
      await until("Running in a container", false, 60000);
      await wait(3000);
      await command("Terminal: Create New Terminal");
      await glide(250, 498, 100);
      await wait(2500);
      begin();
      await wait(300);
      await type('podman ps --format "{{.Names}} {{.Status}}"', 22);
      await wait(300);
      await key("Enter");
      await wait(1300);
      await click(onHost);
      mark("cutStart", 700);
      await until("Running in a container", true, 90000);
      mark("cutEnd", -200);
      await wait(700);
      await click([170, 480]);
      await key("ArrowUp");
      await wait(250);
      await key("Enter");
      await wait(2000);
      // No zoom: the panel and the terminal must show the same container name side by side.
      await click("Running in a container");
      await until(".omp-container-popover");
      await wait(3000);
      await key("Escape");
      await wait(400);
      await click([590, 435]);
      // A bare command gets no title from the model, and the chat then shows an error card.
      await type("Check the operating system with uname -sm", 28);
      await wait(300);
      await key("Enter");
      mark("cutStart", 800);
      await glide(250, 498, 600);
      await done();
      mark("cutEnd", -900);
      await wait(3200);
    },
  },

  "chat-settings": {
    options: { approvals: "yolo" },
    play: async ({ page, wait, type, key, done, begin, click, command, still, glide }) => {
      await type("Run bun test, then name the files in src", 10);
      await key("Enter");
      await done();
      await command("Open Extension Settings");
      await wait(2000);
      let settings;
      for (const frame of page.frames()) {
        if (await frame.$(".omp-settings").catch(() => null)) {
          settings = frame;
        }
      }
      await settings.evaluate(() =>
        [...document.querySelectorAll(".omp-settings-rail-item")]
          .find((e) => e.innerText.trim() === "Chat")
          .click(),
      );
      await wait(1000);
      begin();
      await wait(700);
      const box = await settings.$eval("select", (e) => {
        const r = e.getBoundingClientRect();

        return [r.x + r.width / 2, r.y + r.height / 2];
      });
      // The list of a native select is drawn by the system and never shows in a capture.
      await glide(5 + box[0], 37 + box[1]);
      await wait(400);
      await settings.select("select", "compact");
      await wait(1800);
      await settings.select("select", "comfortable");
      await wait(1300);
      await still(() => page.mouse.move(190, 330));
      for (let i = 0; i < 60; i++) {
        await settings.evaluate(() =>
          document.querySelector(".omp-settings-content").scrollBy(0, 24),
        );
        await wait(35);
      }
      await wait(2300);
    },
  },
};
