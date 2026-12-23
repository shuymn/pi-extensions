export type NotifyLevel = "info" | "warning" | "error";

type NotifyContext = {
  hasUI?: boolean;
  ui: { notify(message: string, type?: NotifyLevel): void };
};

type ModeContext = {
  mode?: string;
};

export function isTuiMode(ctx: ModeContext): boolean {
  return ctx.mode === undefined || ctx.mode === "tui";
}

/**
 * Notify only when a UI is attached. UI-only extensions can call this without
 * guarding on `ctx.hasUI` themselves; headless runs become a no-op.
 * Returns whether the notification was delivered.
 */
export function notifyIfUI(
  ctx: NotifyContext,
  message: string,
  level: NotifyLevel = "info",
): boolean {
  if (ctx.hasUI === false) return false;
  ctx.ui.notify(message, level);
  return true;
}
