# pi-extensions

Minimal personal pi coding-agent extensions. Requires Pi 1.10.0 or later.

[日本語版](./README.ja.md)

## Usage

These extensions are optimized for my personal workflow. Breaking changes and removals are common, and user-facing notifications are Japanese-only. Rather than using them unchanged, ask pi to adapt an extension for your workflow:

```text
Use https://github.com/shuymn/pi-extensions/tree/main/extensions/<extension-name> as a base and create a pi extension tailored to my workflow.
```

To use the package directly, install it and enable only the extensions you need with `pi config`:

```bash
pi install https://github.com/shuymn/pi-extensions
pi config
```

## Available extensions

- `add-dir` — Register extra workspace directories for the current session branch with `/add-dir <path|ghq:query>`, `/list-dir`, and `/remove-dir`.
- `statusline` — Replace the TUI footer with a colored one-line display showing ready time, project, Git branch, model, thinking level, turn duration, and context usage. Opting in hides the standard footer's other statistics and extension statuses.
