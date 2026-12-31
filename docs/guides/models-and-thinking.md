# Models and thinking

The controls below the message box let you choose which model answers and how much effort it spends reasoning. For a longer investigation, you can give the model more time to think. For routine questions, use a lower level or let Auto choose for each message. This guide also covers session modes.

## Table of contents <!-- omit in toc -->

- [Pick a model and thinking level](#pick-a-model-and-thinking-level)
- [Local models](#local-models)
- [Modes](#modes)

## Pick a model and thinking level

![Moving to another model in the list, raising its thinking level on the slider, switching to it, then turning Auto on](../assets/videos/model-thinking.mp4)

The model control sits in the dock below the message box, shows the model and its thinking level, and applies to the focused pane. If no models appear, [set up a model in omp](../reference/troubleshooting.md#sign-in-and-models).

- To switch models, click the model control, run **Pick Model** from the Command Palette, or type ++dollar++ or `/switch` in the message box.
- In the model list, click a provider's icon on the left to see only its models. You can turn on several; click an icon again to turn it off. With none on, all models show.
- The labels next to a model, such as **default** or **slow**, are the omp roles it holds. A dashed label means that omp chose the model itself, because none is set for that role. Point at a label to see what the role is for.
- Your saved omp model presets, which set the models of the roles and can set a thinking level, are at the top of the model list and of the list that ++dollar++ opens, with a check on the active one. Click their icon on the left to see only presets. Click a preset to switch to it, or highlight it with ++up++ and ++down++ and press ++enter++. By default, new sessions then start on that preset too. To create one from the current models, type `/modelpreset save` and a name.
- To set the thinking level, click the model control and move the slider at the foot of the list, or press ++left++ and ++right++ while the search box is empty. You can also run **Pick Thinking Level**.
- The slider belongs to the highlighted model, which is named on it. The list opens on the current model, whose level changes at once. Highlight another model with ++up++ and ++down++ to choose its level first, then press ++enter++ to switch to it with that level. The list that ++dollar++ opens has the same slider; there, ++left++ and ++right++ move it until you type a search.
- Higher levels can improve reasoning, but take longer and cost more. The slider offers only the levels the model supports.
- Turn on **Auto** to let omp pick a level for each message. Choosing a level yourself turns Auto off.
- Press ++shift+tab++ in the message box to cycle through **Off** (when the model can turn thinking off), **Auto** and the model's thinking levels, in the same order as in the omp terminal. The model list opens to show the level, and the focus stays in the message box.

## Local models

You can chat with models that run on your own machine, with no cloud account: the model requests go to a server on your computer instead of a cloud provider. omp finds LM Studio and Ollama on their default addresses, so their models show in the model list next to the cloud ones. Other omp features, such as web search, can still reach the network.

![Asking about a file with an LM Studio model, then with an Ollama model](../assets/videos/models-local.mp4)

- Start LM Studio's local server or Ollama, then pick one of its models as usual. The model control shows the provider, such as **LM-STUDIO** or **OLLAMA**.
- If the server runs on a different address, set the `LM_STUDIO_BASE_URL` environment variable for LM Studio, or `OLLAMA_BASE_URL` or `OLLAMA_HOST` for Ollama, before you start VS Code.
- Local models answer as fast as your hardware allows. A large model can think for a long time before it writes the first word.

## Modes

![Turning on several modes from the modes control in the dock](../assets/videos/modes.mp4)

Modes are switches that change how omp works for the session, such as running a second model as an advisor or asking the provider for faster service.

Click the modes control in the dock to turn modes on or off. You can use several at once. Available modes depend on the model, and modes reset when you start or switch sessions.

**Loop** repeats your next prompt after every turn. Its switch starts a loop without a limit, and its row shows how much of a loop is left. See [Start a loop](loops.md#start-a-loop) for loops with a limit.

While the advisor is on, its row shows the model that reviews each turn next to its name. With several advisors, each one shows on its own line by name. An advisor that cannot review, for example because its quota ran out, shows why beside its model, or alone when it has no model.
