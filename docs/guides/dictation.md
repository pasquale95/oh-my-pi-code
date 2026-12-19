<!-- markdownlint-disable MD045 -->

# Dictation

You can speak a prompt instead of typing it. omp records your microphone and turns your speech into text in the message box. You read the text, change it if you want, and send it as usual. Dictation is off by default in omp, so [turn it on](#turn-it-on) first.

## Table of contents <!-- omit in toc -->

- [Dictate a prompt](#dictate-a-prompt)
- [Turn it on](#turn-it-on)

## Dictate a prompt

![Dictating a prompt with the microphone and sending it](../assets/videos/dictation.mp4)

With an empty message box and an idle agent, the send button becomes a microphone. As soon as you type, it turns back into the send arrow. You can also dictate from the keyboard while the cursor is in the message box.

=== "![](../assets/apple.svg){ .omp-tab-icon } macOS"

    | Key | What it does |
    | --- | --- |
    | ++cmd+alt+v++ | Start or stop recording |
    | ++enter++ while recording | Stop recording. Press it again to send the final text |

=== "![](../assets/windows.svg){ .omp-tab-icon } Windows"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+alt+v++ | Start or stop recording |
    | ++enter++ while recording | Stop recording. Press it again to send the final text |

=== "![](../assets/linux.svg){ .omp-tab-icon } Linux"

    | Key | What it does |
    | --- | --- |
    | ++ctrl+alt+v++ | Start or stop recording |
    | ++enter++ while recording | Stop recording. Press it again to send the final text |

- While you speak, the dock glows and the text omp has understood so far appears in the message box. The message box is locked until you stop.
- When you stop, the final text lands in the message box once and you can edit it.
- Dictation never sends a prompt on its own.
- The first time, the button spins while omp loads the speech model, and longer if it still has to download it.

## Turn it on

Dictation is off by default in omp. The extension does not record or transcribe anything itself: omp does both, and the microphone shows as soon as omp has dictation on.

- Set `stt.enabled: true` in omp's settings.
- Pick a speech model for the `dictation` model role, for example with `omp setup speech`, which downloads it right away. A model you pick another way is downloaded the first time you dictate, unless it is already on your machine.
- Set `stt.language` if you do not speak English.

![The Show dictation switch on the extension's settings page](../assets/images/dictation-setting.png)

To hide the microphone even with dictation on in omp, turn off `omp.dictation.enabled` in VS Code, or **Show dictation** on the extension's settings page. The extension never changes omp's settings for you. If the microphone does not show or dictation fails, see [Dictation does not work](../reference/troubleshooting.md#dictation-does-not-work).
