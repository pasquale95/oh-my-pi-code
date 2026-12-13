# Approvals and questions

How the extension handles the moments when the agent needs the user: approving a tool call, answering the agent's questions, and the generic prompts the CLI can raise. All three follow one principle: the CLI decides when to ask, the user decides the answer, and the extension only shows and forwards.

For how this looks in the chat, see [Approvals and questions](../guides/approvals-and-questions.md).

## Table of contents <!-- omit in toc -->

- [Who decides](#who-decides)
- [Tool approvals](#tool-approvals)
  - [Placing an approval](#placing-an-approval)
  - [Answering](#answering)
- [Agent questions](#agent-questions)
  - [The question form](#the-question-form)
  - [Validation and timeouts](#validation-and-timeouts)
  - [The recap](#the-recap)
- [Generic requests](#generic-requests)
- [Requests while omp starts](#requests-while-omp-starts)
- [Cancellation](#cancellation)

## Who decides

The approval policy belongs to `omp`, not to the extension.

```mermaid
flowchart LR
    P["omp config: approval mode, per-tool policies"] --> C[omp CLI]
    C -->|request, only if gated| E[Extension]
    E -->|shows| U[User]
    U -->|Approve or Deny| E
    E -->|forwards the literal answer| C
```

- Whether a call needs approval is decided only by the user's `omp` configuration. Under `omp`'s default mode most calls arrive without any request, and that is correct.
- The extension starts the CLI with no approval-mode flag, never answers on the user's behalf, never caches a decision and never infers a policy.
- There is no client-side mode engine. A mode switch that changed approval behaviour would make the extension a second policy engine: it would have to mirror `omp`'s rules to stay correct, and could silently override a user who chose a mode on purpose. Such a control comes back only when the CLI can both set the mode and report it, because a mode indicator that guesses is worse than none.
- To change policy the user edits `omp`'s own settings (see [Settings ownership](../reference/settings.md#settings-ownership)).

## Tool approvals

An approval request is a choice the CLI raises before running a gated tool, or when a CLI extension asks for a permission. The CLI marks it as an approval itself; the extension never guesses from its text. A tool approval offers **Approve** (or **Approve Once**) and **Deny**, and may add choices that remember the decision, such as approving for the session. The agent's turn waits until the user answers.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Chat view
    participant H as Extension host
    participant C as omp CLI

    W->>H: prompt intent
    H->>C: prompt
    C-->>H: tool started (may come before or after the request)
    C-->>H: approval request (Approve / Deny / more choices)
    H->>H: match the request to a running tool
    H-->>W: pending approval
    U->>W: Approve
    W->>H: answer intent with the chosen option
    H->>C: answer with that option
    C-->>H: tool ended with result
    H-->>W: card shows the result
```

### Placing an approval

The request carries the tool name and the tool's detail text in its title but no tool call id. The extension uses them only to decide where to show the approval. A permission request whose title names no tool shows on its own.

```mermaid
flowchart TD
    R[Approval request] --> N[Running tools with that name, minus those holding another open approval]
    N --> Q{How many left?}
    Q -->|one| IN[Show inside that tool's card]
    Q -->|several| M{Exactly one whose arguments appear in the request text?}
    M -->|yes| IN
    M -->|no| SA[Show on its own with its own title]
    Q -->|none| SA
```

- A text the CLI shortened is matched by its shown start and its total length.
- A chained shell command that the CLI lists part by part never contains the whole command, so with several shell commands running its approval is shown on its own. Identical commands match several tools and are also shown on their own.
- The CLI may send the request before the tool appears as started. A separate approval is therefore common, not a sign of a fault.
- **Wrong placement costs a label, never a decision.** A request that cannot be placed is still shown, so it fails closed. The user can always answer it.
- Several approvals can be open at once and are answered in any order.

### Answering

The user's click is forwarded exactly, and nothing else is sent. The card shows one button per choice the CLI offered and locks after the first click.

- **Approve** lets the CLI run the tool. **Deny** tells it not to; the card shows the tool as denied and not executed.
- Extra choices are sent with the label the CLI gave them. The CLI decides what they mean.
- The card can also be dismissed with its close button or Escape, without picking a choice. The CLI receives a cancellation and decides what it means; for a tool approval it means the tool does not run.
- Only an open approval and one of its own choices are accepted. A repeated, unknown or unoffered answer is dropped and sends nothing.
- What happens after the answer is up to the CLI. The extension never runs or skips a tool itself.

## Agent questions

The agent asks the user one or more questions as one HTML form. The CLI sends the whole form in one request; the extension reads its fields and shows them in a question form. Each field is a single choice, a multiple choice or a text answer, with the text and images the agent placed around it. A deck of yes/no cards becomes one required single choice per card, labelled with the deck's two sides, so an untouched card reads as unanswered; like any required field it can still be sent blank. The reply carries `true` or `false` per answered card and leaves skipped cards out.

```mermaid
sequenceDiagram
    participant C as omp CLI
    participant H as Extension host
    participant W as Question form
    participant U as User

    C->>H: form request (id, HTML form, optional timeout)
    H->>H: read the form's fields
    H-->>W: open the form
    loop until the user submits
        U->>W: pick options, write text or Other, switch tabs
    end
    U->>W: Submit answers
    W->>H: all answers
    H->>H: check the answers against the form
    alt the CLI would reject an answer
        H-->>W: show the problem on that field
    else the CLI accepts the answers
        H->>C: one reply with the form data
        H-->>W: close the form
        C-->>H: tool ended with the answers
        H-->>W: recap in the transcript
    end
```

- **Matched by request id.** Nothing is predicted from the tool's lifecycle, and the form may arrive before the tool shows as started.
- **One form at a time.** A new form cancels the previous one.
- **The HTML never reaches the view.** The host turns it into fields, text, lists, tables and images, so nothing the agent wrote can run in the view. Only images embedded in the form are shown; an image that would have to be loaded from elsewhere is replaced by its description.
- **Native question batches are off.** The extension does not switch them on, so the CLI reports them as unavailable to its own extensions. A CLI extension that wants one must provide its own fallback, as Ratchet does. A batch request that still arrives is cancelled.

### The question form

The form keeps every answer local until the user submits the whole form.

```mermaid
stateDiagram-v2
    [*] --> Editing: form arrives
    Editing --> Editing: pick, type Other, switch tab, collapse
    Editing --> Submitted: Submit answers
    Editing --> Cancelled: Close or Escape
    Editing --> Gone: CLI cancels or times out
    Submitted --> [*]
    Cancelled --> [*]
    Gone --> [*]
```

- Selecting an option sends nothing to the CLI. Switching tabs or collapsing the form keeps the drafts. **Submit answers** sends one reply for the whole form at any time, even with required fields empty, because the CLI treats the form's rules as hints.
- A choice field with two or more options can also take an **Other** answer. It counts only when selected and its text is not empty, and with multiple choice it can combine with listed options.
- The options the agent recommends start selected, so the form shows what the agent suggests and what a timeout would send. A recommended option that is also disabled keeps the badge but is not selected, because a disabled option is never sent.
- A single-choice field can be cleared, so the user can leave it unanswered even after a default.
- **Enter in an answer control never sends.** Enter only sets an answer: on a single-choice option it picks the option and moves to the next question in order, on **Other** it opens the text box, in a one-line text field it keeps the text and moves to the next question in order, on a checkbox it ticks or unticks it and stays, and a multi-line text field keeps Enter for new lines. On the last question Enter does not move. A focused **Submit answers** button still sends with Enter or Space. A mouse click on a single-choice option moves to the next unanswered question. Ctrl or Cmd with Enter sends the whole form from any control in the card, question tabs included, the same as **Submit answers**.
- **Focus.** The form takes focus on its first option when it appears, so it can be answered from the keyboard. A text field that already holds a draft keeps focus, so typing is never redirected into the form. When the form closes while holding focus, focus returns to the composer.
- Close or Escape cancels the whole form. Escape that another control used first, such as closing a picker, ending a rename or accepting an input-method candidate, does not reach the form.

### Validation and timeouts

The host checks the form and the answers before anything reaches the CLI. The CLI treats the form's own rules as hints, so the host stops answers the CLI would reject, plus one rule of its own: a name carries only one answer, because the CLI's data holds one value per name.

| Case | Behaviour |
| --- | --- |
| A form that cannot be read | Cancelled at once, so the agent is never left waiting |
| A form without any field | Answered at once with no data |
| A reply for a form that is no longer open | Dropped, so a stale or duplicate reply never answers a different request |
| A submission that does not cover every field in order, or picks an unlisted or disabled option, or breaks single-choice limits | Marked on its field and not sent |
| The form's own rules: required fields, number limits, text length, patterns, email addresses and URLs | Not enforced. The answers are sent as they are |
| Answers the CLI could not tell apart: two picked options with the same value | Rejected |
| Fields sharing a name with different answers | Rejected by the extension, because the data holds one value per name. Fields the user left unanswered do not count: the name sends the one answer given, or nothing when none is |

**The timeout belongs to the CLI.** The form shows the time left even if the user switches tabs or first sees the question after it arrives. The countdown does not depend on the user's clock matching the remote host's, but it can lag by the time an update takes to reach the view. When time runs out the CLI closes the request and answers with the form's defaults; if a required field has no default, it records no answer instead.

### The recap

Answered questions stay in the transcript as an expandable recap at the tool's position.

- The recap is built from the tool's call and its final result, not from the form's temporary state, so it looks the same after a reload or when a session is reopened.
- It shows the status and each field's question with its answer, plus any notes the user added to an option. Answers to password fields are masked.
- When the CLI answered with defaults because time ran out, the recap says so, because those answers are not the user's choice. When time ran out with no answer recorded, it shows the question as not answered with the CLI's explanation.
- While a form is open the transcript shows no second card for it; the form is the only place to answer.

## Generic requests

Other prompts the CLI can raise use one generic form: a choice from a list, a yes or no confirmation, a line of text, or a longer text in an editor field.

- The form shows the CLI's title and options as they are, without interpreting them.
- Several requests can be open at once and are answered independently.
- Each answer goes back in the shape its kind expects: the chosen value, a yes or no, or the typed text. Closing the form cancels the request.
- A choice the CLI marks as an approval shows as an approval card instead.
- Focus and keys follow the question form's rules: a request takes focus when it appears, keeps a typed draft's focus, returns focus to the composer when it closes while holding it, and does not submit or cancel while an input method is composing. Escape cancels; Enter submits a line of text, and in an editor field Ctrl or Cmd with Enter submits.

## Requests while omp starts

A CLI extension can ask the user something while `omp` is still starting, and `omp` waits for the answer before it finishes its handshake. The extension shows these requests as soon as they arrive, so startup can go on.

```mermaid
sequenceDiagram
    participant C as omp CLI
    participant H as Extension host
    participant W as Chat view
    participant U as User

    C-->>H: ready
    H->>C: protocol negotiation (held by the CLI)
    C-->>H: request from a CLI extension
    H-->>W: show the request on the startup screen
    U->>W: answer
    W->>H: answer intent
    H->>C: answer, sent at once
    C-->>H: negotiation acknowledged
    H-->>W: chat ready
```

- Any kind of request can arrive this way: an approval, a question form or a generic request, using the same card as during a session.
- Until `omp` is ready the request is the only thing the user can act on. The composer and session actions stay unavailable.
- Answers are sent at once. Every other message waits until the handshake completes.
- The startup time limit stops while a request is open, because the user may need longer to answer, and starts again in full when the last open request is answered or withdrawn.
- A native notification points to the request when the chat is not in view.

## Cancellation

A request can end without an answer from the user, and every path still sends the CLI exactly one reply or removes the request. Leaving a request unanswered would hang the agent's turn, so a cancellation is always better than silence.

| Event | Effect |
| --- | --- |
| User closes the form or presses Escape | The extension replies "cancelled" |
| CLI cancels a request (for example on timeout) | The request disappears from the chat |
| User aborts the turn | The open question and open approvals are cancelled; the CLI treats a cancelled approval as a denial |
| New session or session switch | The open question is cancelled |
| A pane closes or the extension shuts down | Every open request is cancelled before the CLI stops |
| User selects **Restart CLI** while a startup dialog is open | Restart waits for startup to finish. Answering or cancelling the dialog lets startup continue |
| User restarts an established connection while a request is open | The extension closes the CLI's input, and the CLI drops its open requests as it shuts down |
