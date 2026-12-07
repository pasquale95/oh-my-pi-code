# Models and thinking

The controls below the message box let you choose which model answers and how much effort it spends reasoning. For a longer investigation, you can give the model more time to think. For routine questions, use a lower level or let Auto choose for each message. This guide also covers session modes.

## Table of contents <!-- omit in toc -->

- [Pick a model and thinking level](#pick-a-model-and-thinking-level)
- [Modes](#modes)

## Pick a model and thinking level

![Picking a model from the list, then setting the thinking level with the slider](../assets/videos/model-thinking.mp4)

The model and thinking controls sit in the dock below the message box and apply to the focused pane. If no models appear, [set up a model in omp](../reference/troubleshooting.md#sign-in-and-models).

- To switch models, click the model control, run **Pick Model** from the Command Palette, or type ++dollar++ or `/switch` in the message box.
- To set the thinking level, click the thinking control or run **Pick Thinking Level**, then move the slider. Higher levels can improve reasoning, but take longer and cost more. The slider offers only the levels the model supports.
- Turn on **Auto** to let omp pick a level for each message. Choosing a level yourself turns Auto off, and Auto resets when you reload the window or change models.

These shortcuts work in the message box and use ++ctrl++ on every platform.

| Key | What it does |
| --- | --- |
| ++ctrl+shift+right++ | Raise the thinking level by one step |
| ++ctrl+shift+left++ | Lower the thinking level by one step |
| ++ctrl+shift+up++ | Turn Auto thinking on or off |

## Modes

![Turning on several modes from the modes control in the dock](../assets/videos/modes.mp4)

Modes are switches that change how omp works for the session, such as running a second model as an advisor or asking the provider for faster service.

Click the modes control in the dock to turn modes on or off. You can use several at once. Available modes depend on the model, and modes reset when you start or switch sessions.
