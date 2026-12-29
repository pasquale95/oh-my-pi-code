// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Pasquale Convertini <pasqualeconvertini95@gmail.com>

// One entry for each clip, named like its video. recorder.js runs `play` next to the page, so a scene
// uses only the helpers it receives. Positions are CSS pixels in the 800 x 520 window.

/** The clips and what each one needs: `gif` names the README GIF, `options` go to `prepare`. */
export const scenes = {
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
    play: async ({ wait, mark, type, click, until, locate, key, begin }) => {
      // The first time, the list takes a while to load.
      await click(".omp-pill");
      await until(".omp-popover-row");
      await key("Escape");
      await click([250, 498]);
      await click([590, 420]);
      begin();
      await wait(500);
      await click(".omp-pill");
      mark("zoomIn", 0, 590, 335);
      await until(".omp-popover-row");
      await wait(1300);
      await type("gpt-6.2", 110);
      await wait(1100);
      await click(".omp-popover-row");
      await wait(1100);
      await click(".omp-effort");
      await until(".omp-thinking-popover");
      await wait(800);
      const s = await locate(".omp-thinking-slider-input");
      await click([s[0] + s[2] * 0.5, s[1] + s[3] / 2]);
      await wait(1200);
      await key("Escape");
      mark("zoomOut", 300);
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
    play: async ({ wait, mark, type, key, until, done, begin }) => {
      // The first time, the model list takes a while to load.
      await type("$");
      await until('[role="listbox"]');
      await key("Escape");
      await key("Backspace");
      begin();
      await wait(500);
      mark("zoomIn", 0, 590, 335);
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
      await key("Enter");
      await wait(500);
      await type(" $");
      await until('[role="listbox"]');
      await wait(700);
      await type("opus", 110);
      await wait(900);
      await key("Enter");
      await wait(900);
      await key("Enter");
      mark("zoomOut", 200);
      mark("cutStart", 1500);
      await done();
      mark("cutEnd", -900);
      await wait(2500);
    },
  },

  "slash-commands": {
    gif: "slash-commands",
    play: async ({ wait, mark, type, key, until, done }) => {
      mark("zoomIn", 200, 590, 335);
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
    play: async ({ wait, mark, type, key, until, click, locate, begin, glide }) => {
      // Three separate bugs, so the loop is still going when it is ended by hand.
      const fs = await import("node:fs");
      const change = (file, from, to) => {
        const path = `/tmp/omp-demo/pie-shop/src/${file}.ts`;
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
