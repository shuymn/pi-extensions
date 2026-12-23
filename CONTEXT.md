# Pi Extensions

This context describes a minimal Pi package of optional TUI and workspace extensions. Pi owns the conversation, model routing, tool composition, and execution lifecycle.

## Language

**Pi Extension Package**:
A package of independently selectable Pi Extensions declared through `package.json` `pi.extensions`.
_Avoid_: Extension framework, agent harness

**Pi Extension**:
A runtime module that registers user commands, lifecycle hooks, or TUI behavior on `ExtensionAPI`.
_Avoid_: Workflow engine, skill

**Slash Command**:
A user-invoked `/command` registered by a Pi Extension.
_Avoid_: Prompt template, LLM tool

**Additional Workspace Root**:
A canonical directory path registered in session branch state by `add-dir` and appended to the turn's system prompt.
_Avoid_: Cloned scratch workspace, chroot

**Custom Footer**:
The single-line TUI statusline installed via `ctx.ui.setFooter()` in interactive TUI mode, replacing Pi's standard footer rows while active.
_Avoid_: Status widget, notification banner
