import type { Dirent } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import type {
  ExecResult,
  ExtensionAPI,
  ExtensionContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";

import { notifyIfUI } from "../../lib/tui";

const STATE_TYPE = "add-dir-state";
const GHQ_PREFIX = "ghq:";

type AddedDir = {
  name: string;
  path: string;
};

type PathSeparator = "/" | "\\";

type PathCompletionQuery = {
  baseDirInput: string;
  entryPrefix: string;
  separator: PathSeparator;
};

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return path;
}

async function resolveExistingDirectory(input: string, cwd: string): Promise<AddedDir> {
  const expanded = expandHome(input);
  const absolute = resolve(cwd, expanded);
  const canonical = await realpath(absolute);
  const stats = await stat(canonical);

  if (!stats.isDirectory()) {
    throw new Error(`Not a directory: ${canonical}`);
  }

  return {
    name: basename(canonical),
    path: canonical,
  };
}

function parsePathCompletionPrefix(argumentPrefix: string): PathCompletionQuery {
  if (argumentPrefix === "~") return { baseDirInput: "~/", entryPrefix: "", separator: "/" };

  const slash = argumentPrefix.lastIndexOf("/");
  const backslash = process.platform === "win32" ? argumentPrefix.lastIndexOf("\\") : -1;
  const separator = backslash > slash ? "\\" : "/";
  const split = Math.max(slash, backslash) + 1;
  const entryPrefix = argumentPrefix.slice(split);
  if (entryPrefix === "." || entryPrefix === "..") {
    return { baseDirInput: `${argumentPrefix}${separator}`, entryPrefix: "", separator };
  }

  return { baseDirInput: argumentPrefix.slice(0, split), entryPrefix, separator };
}

function isUnsafeBareCompletionName(name: string): boolean {
  return name === "~" || name.toLowerCase().startsWith(GHQ_PREFIX) || name.trimStart() !== name;
}

function formatDirectoryCompletionValue(
  baseDirInput: string,
  name: string,
  separator: PathSeparator,
): string {
  if (!baseDirInput) {
    if (isUnsafeBareCompletionName(name)) return `.${separator}${name}${separator}`;
    return `${name}${separator}`;
  }
  return `${baseDirInput}${name}${separator}`;
}

async function getDirectoryCompletions(
  argumentPrefix: string,
  cwd: string,
): Promise<AutocompleteItem[] | null> {
  const query = parsePathCompletionPrefix(argumentPrefix);
  const baseDirPath = resolve(cwd, expandHome(query.baseDirInput || "."));
  let entries: Dirent[];

  try {
    entries = await readdir(baseDirPath, { withFileTypes: true });
  } catch {
    return null;
  }

  const suggestions: AutocompleteItem[] = [];
  for (const entry of entries) {
    if (!entry.name.startsWith(query.entryPrefix)) continue;

    let isDirectory = entry.isDirectory();
    if (!isDirectory) {
      if (!entry.isSymbolicLink()) continue;

      try {
        isDirectory = (await stat(resolve(baseDirPath, entry.name))).isDirectory();
      } catch {
        continue;
      }
      if (!isDirectory) continue;
    }

    const value = formatDirectoryCompletionValue(query.baseDirInput, entry.name, query.separator);
    suggestions.push({ value, label: value });
  }

  suggestions.sort((left, right) => left.value.localeCompare(right.value));
  return suggestions.length > 0 ? suggestions : null;
}

function isAddedDir(value: unknown): value is AddedDir {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AddedDir).name === "string" &&
    typeof (value as AddedDir).path === "string"
  );
}

function formatDirs(dirs: readonly AddedDir[]): string {
  return dirs.map((dir) => `- ${dir.name}: ${dir.path}`).join("\n");
}

function validateGhqQuery(input: string): string {
  const query = input.trim();
  if (!query) {
    throw new Error("ghq: の後にリポジトリ名を指定してください。例: /add-dir ghq:<repo>");
  }

  return query;
}

async function listGhqRepositories(pi: ExtensionAPI, query: string): Promise<string[]> {
  let result: ExecResult;
  try {
    result = await pi.exec("ghq", ["list", "-p", "--exact", "--", query]);
  } catch (error) {
    const message =
      error instanceof Error && error.message ? error.message : "ghq list command failed";
    throw new Error(message);
  }

  if (result.code !== 0) {
    const details = [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join("\n");
    throw new Error(details || "ghq list command failed");
  }

  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function restoreDirsFromBranch(entries: readonly SessionEntry[]): AddedDir[] {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== "custom" || entry.customType !== STATE_TYPE) continue;

    const data = entry.data as { dirs?: unknown } | undefined;
    if (!Array.isArray(data?.dirs)) continue;

    return data.dirs.filter(isAddedDir);
  }

  return [];
}

async function restoreDirs(ctx: Pick<ExtensionContext, "sessionManager">): Promise<AddedDir[]> {
  const restored = restoreDirsFromBranch(ctx.sessionManager.getBranch());

  return (
    await Promise.all(
      restored.map(async (dir) => {
        try {
          const stats = await stat(dir.path);
          return stats.isDirectory() ? dir : undefined;
        } catch {
          return dir;
        }
      }),
    )
  ).filter((dir): dir is AddedDir => dir !== undefined);
}

export default function (pi: ExtensionAPI) {
  let dirs: AddedDir[] = [];
  let sessionCwd: string | undefined;

  function persist(nextDirs: AddedDir[]) {
    pi.appendEntry(STATE_TYPE, { dirs: nextDirs });
    dirs = nextDirs;
  }

  async function addDirectory(
    input: string,
    cwd: string,
  ): Promise<{ dir: AddedDir; alreadyAdded: boolean }> {
    const dir = await resolveExistingDirectory(input, cwd);

    const samePath = dirs.find((existing) => existing.path === dir.path);
    if (samePath) {
      return { dir: samePath, alreadyAdded: true };
    }

    const baseName = dir.name;
    const registeredNames = new Set(dirs.map((existing) => existing.name));
    for (let suffix = 2; registeredNames.has(dir.name); suffix += 1) {
      dir.name = `${baseName}-${suffix}`;
    }

    persist([...dirs, dir]);
    return { dir, alreadyAdded: false };
  }

  function notifyAddDirectoryResult(
    ctx: Pick<ExtensionContext, "hasUI" | "ui">,
    dir: AddedDir,
    alreadyAdded: boolean,
  ): void {
    notifyIfUI(
      ctx,
      alreadyAdded
        ? `すでに登録済みです: ${dir.name}: ${dir.path}`
        : `ディレクトリを追加しました: ${dir.name}: ${dir.path}`,
      "info",
    );
  }

  async function addGhqDirectory(
    queryInput: string,
    ctx: Pick<ExtensionContext, "cwd" | "hasUI" | "ui">,
  ): Promise<void> {
    const query = validateGhqQuery(queryInput);
    let candidates: string[];
    try {
      candidates = await listGhqRepositories(pi, query);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notifyIfUI(ctx, `ghq リポジトリの検索に失敗しました: ${message}`, "error");
      return;
    }

    if (candidates.length === 0) {
      notifyIfUI(ctx, `既存の ghq リポジトリが見つかりませんでした: ${query}`, "error");
      return;
    }

    if (candidates.length > 1) {
      notifyIfUI(
        ctx,
        [
          `複数の ghq リポジトリが見つかりました: ${query}`,
          ...candidates.map((candidate) => `- ${candidate}`),
          "ghq:<org>/<repo> など、より具体的な指定にしてください。",
        ].join("\n"),
        "error",
      );
      return;
    }

    try {
      const { dir, alreadyAdded } = await addDirectory(candidates[0], ctx.cwd);
      notifyAddDirectoryResult(ctx, dir, alreadyAdded);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notifyIfUI(ctx, `ディレクトリの登録に失敗しました (${candidates[0]}): ${message}`, "error");
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    sessionCwd = ctx.cwd;
    dirs = await restoreDirs(ctx);
  });

  pi.on("session_tree", async (_event, ctx) => {
    dirs = await restoreDirs(ctx);
  });

  pi.on("session_shutdown", async () => {
    sessionCwd = undefined;
  });

  pi.registerCommand("add-dir", {
    description:
      "Register an additional directory name for this session, including exact ghq queries such as ghq:<repo>, ghq:<org>/<repo>, or ghq:<host>/<org>/<repo>",
    getArgumentCompletions: async (argumentPrefix) => {
      if (!sessionCwd) return null;

      const normalizedPrefix = argumentPrefix.trimStart();
      if (normalizedPrefix.toLowerCase().startsWith(GHQ_PREFIX)) return null;
      return getDirectoryCompletions(normalizedPrefix, sessionCwd);
    },
    handler: async (args, ctx) => {
      const input = args.trim();
      if (!input) {
        notifyIfUI(ctx, "使い方: /add-dir <path> または /add-dir ghq:<repo>", "error");
        return;
      }

      try {
        if (input.toLowerCase().startsWith(GHQ_PREFIX)) {
          await addGhqDirectory(input.slice(GHQ_PREFIX.length), ctx);
          return;
        }

        const { dir, alreadyAdded } = await addDirectory(input, ctx.cwd);
        notifyAddDirectoryResult(ctx, dir, alreadyAdded);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        notifyIfUI(ctx, message, "error");
      }
    },
  });

  pi.registerCommand("list-dir", {
    description: "List additional directories registered for this session",
    handler: async (_args, ctx) => {
      if (dirs.length === 0) {
        notifyIfUI(ctx, "追加ディレクトリは登録されていません。", "info");
        return;
      }

      notifyIfUI(ctx, formatDirs(dirs), "info");
    },
  });

  pi.registerCommand("remove-dir", {
    description:
      "Remove an additional directory from this session; JSON-quote names or paths with boundary whitespace",
    handler: async (args, ctx) => {
      let input = args.trim();
      if (input.startsWith('"') && input.endsWith('"')) {
        try {
          input = JSON.parse(input) as string;
        } catch {
          notifyIfUI(ctx, "引用符付きの名前・パスは JSON 文字列で指定してください。", "error");
          return;
        }
      }
      if (!input) {
        notifyIfUI(ctx, "使い方: /remove-dir <directory-name-or-path>", "error");
        return;
      }

      const expanded = expandHome(input);
      const resolved = resolve(ctx.cwd, expanded);
      const nextDirs = dirs.filter(
        (dir) => dir.name !== input && dir.path !== input && dir.path !== resolved,
      );

      if (nextDirs.length === dirs.length) {
        notifyIfUI(ctx, `一致する登録ディレクトリがありません: ${input}`, "error");
        return;
      }

      persist(nextDirs);
      notifyIfUI(
        ctx,
        dirs.length === 0
          ? "ディレクトリを削除しました。追加ディレクトリはありません。"
          : `ディレクトリを削除しました。残り:\n${formatDirs(dirs)}`,
        "info",
      );
    },
  });

  pi.on("before_agent_start", async (event) => {
    if (dirs.length === 0) return;

    const context = [
      "Additional workspace roots registered by the user for this session:",
      formatDirs(dirs),
      "",
      "When the user refers to one of the names above, interpret it as the corresponding absolute path.",
      "Use absolute paths when accessing these additional roots.",
    ].join("\n");

    if (event.systemPromptOptions.forceSystemPrompt !== undefined) {
      event.systemPromptOptions.forceSystemPrompt += `\n\n${context}`;
      return;
    }

    event.systemPromptOptions.sections.additional_workspace_roots = context;
  });
}
