import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import {
  createFakePi,
  type ExecCall,
  type ExecResult,
  type FakeCommandDefinition,
} from "../../tests/support/fake-pi";
import addDirExtension from "./index";

type CommandDefinition = FakeCommandDefinition & {
  getArgumentCompletions?: (
    argumentPrefix: string,
  ) => Promise<AutocompleteItem[] | null> | AutocompleteItem[] | null;
  handler: (args: string, ctx: FakeCommandContext) => Promise<void> | void;
};

type FakeCommandContext = {
  cwd: string;
  hasUI?: boolean;
  ui: { notify: (message: string, level: string) => void };
};

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function createTempDir(prefix = "add-dir-test-") {
  const root = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(root);
  return root;
}

function createCommandContext(cwd: string, hasUI = true) {
  const notifications: Array<{ message: string; level: string }> = [];
  return {
    ctx: {
      cwd,
      hasUI,
      ui: {
        notify(message: string, level: string) {
          notifications.push({ message, level });
        },
      },
    },
    notifications,
  };
}

function setup(exec?: (call: ExecCall) => ExecResult | Promise<ExecResult>) {
  const pi = createFakePi<never, CommandDefinition>({ exec });
  addDirExtension(pi as never);
  return pi;
}

async function startSession(pi: ReturnType<typeof setup>, cwd: string, branch: unknown[] = []) {
  for (const handler of pi.getEventHandlers("session_start")) {
    await handler({}, { cwd, sessionManager: { getBranch: () => branch } });
  }
}

async function createStartedPi(
  cwd: string,
  exec?: (call: ExecCall) => ExecResult | Promise<ExecResult>,
) {
  const pi = setup(exec);
  await startSession(pi, cwd);
  return pi;
}

async function getAddDirCompletions(pi: ReturnType<typeof setup>, prefix: string) {
  return (await pi.commands.get("add-dir")?.getArgumentCompletions?.(prefix)) ?? null;
}

function ghqListExec(query: string, stdout: string, stderr = "", code = 0) {
  return (call: ExecCall): ExecResult => {
    if (call.command !== "ghq" || call.args.join(" ") !== `list -p --exact -- ${query}`) {
      throw new Error(`Unexpected command: ${call.command} ${call.args.join(" ")}`);
    }
    return { code, stdout, stderr };
  };
}

describe("add-dir extension", () => {
  test("registers slash commands and session lifecycle hooks without LLM tools", () => {
    const pi = setup();

    expect([...pi.commands.keys()].sort()).toEqual(["add-dir", "list-dir", "remove-dir"]);
    expect(pi.commands.get("add-dir")!.description).toContain("ghq:<repo>");
    expect(pi.commands.get("add-dir")!.getArgumentCompletions).toBeFunction();
    expect([...pi.tools.keys()]).toEqual([]);
    expect([...pi.events.keys()].sort()).toEqual([
      "before_agent_start",
      "session_shutdown",
      "session_start",
      "session_tree",
    ]);
  });

  test("completes sibling directories for ../ prefixes", async () => {
    const root = await createTempDir();
    const cwd = join(root, "current");
    await mkdir(cwd);
    await mkdir(join(root, "bar"));
    await mkdir(join(root, "foo"));
    await writeFile(join(root, "notes.txt"), "not a directory");

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "../")).resolves.toEqual([
      { value: "../bar/", label: "../bar/" },
      { value: "../current/", label: "../current/" },
      { value: "../foo/", label: "../foo/" },
    ]);
  });

  test("completes multi-parent prefixes with or without the trailing slash", async () => {
    const root = await createTempDir();
    const parent = join(root, "parent");
    const cwd = join(parent, "current");
    await mkdir(cwd, { recursive: true });
    await mkdir(join(root, "alpha"));
    await mkdir(join(root, "beta"));
    await writeFile(join(root, "root-file.txt"), "not a directory");

    const pi = await createStartedPi(cwd);

    const expected = [
      { value: "../../alpha/", label: "../../alpha/" },
      { value: "../../beta/", label: "../../beta/" },
      { value: "../../parent/", label: "../../parent/" },
    ];

    await expect(getAddDirCompletions(pi, "../..")).resolves.toEqual(expected);
    await expect(getAddDirCompletions(pi, "../../")).resolves.toEqual(expected);
  });

  test("filters completion candidates by the typed leaf prefix", async () => {
    const root = await createTempDir();
    const cwd = join(root, "current");
    await mkdir(cwd);
    await mkdir(join(root, "foo"));
    await mkdir(join(root, "format"));
    await mkdir(join(root, "bar"));

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "../fo")).resolves.toEqual([
      { value: "../foo/", label: "../foo/" },
      { value: "../format/", label: "../format/" },
    ]);
  });

  test("does not include non-directory entries in completions", async () => {
    const cwd = await createTempDir();
    await mkdir(join(cwd, "alpha"));
    await writeFile(join(cwd, "beta.txt"), "not a directory");

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "")).resolves.toEqual([
      { value: "alpha/", label: "alpha/" },
    ]);
  });

  test("trims leading whitespace from completion prefixes", async () => {
    const root = await createTempDir();
    const cwd = join(root, "current");
    await mkdir(cwd);
    await mkdir(join(root, "foo"));

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, " ../fo")).resolves.toEqual([
      { value: "../foo/", label: "../foo/" },
    ]);
  });

  test("prefixes unsafe bare directory names and supports literal ~foo paths", async () => {
    const cwd = await createTempDir();
    await mkdir(join(cwd, "~"));
    await mkdir(join(cwd, "ghq:repo"));
    await mkdir(join(cwd, " leading"));
    await mkdir(join(cwd, "~foo"));

    const pi = await createStartedPi(cwd);
    const completions = await getAddDirCompletions(pi, "");

    expect(completions).toContainEqual({ value: "./~/", label: "./~/" });
    expect(completions).toContainEqual({ value: "./ghq:repo/", label: "./ghq:repo/" });
    expect(completions).toContainEqual({ value: "./ leading/", label: "./ leading/" });
    expect(completions).toContainEqual({ value: "~foo/", label: "~foo/" });
    await expect(getAddDirCompletions(pi, "~f")).resolves.toEqual([
      { value: "~foo/", label: "~foo/" },
    ]);
  });

  test("completes absolute directory prefixes", async () => {
    const cwd = await createTempDir();
    const root = await createTempDir();
    await mkdir(join(root, "foo"));
    await mkdir(join(root, "format"));
    await mkdir(join(root, "bar"));

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, `${root}${sep}fo`)).resolves.toEqual([
      { value: `${root}${sep}foo${sep}`, label: `${root}${sep}foo${sep}` },
      { value: `${root}${sep}format${sep}`, label: `${root}${sep}format${sep}` },
    ]);
  });

  test("returns no filesystem completions for ghq prefixes", async () => {
    const cwd = await createTempDir();
    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "ghq:repo")).resolves.toBeNull();
  });

  test("returns no completions when the base directory is missing or unreadable", async () => {
    const cwd = await createTempDir();
    const locked = join(cwd, "locked");
    await mkdir(locked);

    const pi = await createStartedPi(cwd);
    const missing = await getAddDirCompletions(pi, "missing/");
    let unreadable: AutocompleteItem[] | null;

    if (process.platform === "win32") {
      await writeFile(join(cwd, "not-a-dir"), "plain file");
      unreadable = await getAddDirCompletions(pi, "not-a-dir/");
    } else {
      await chmod(locked, 0);
      try {
        unreadable = await getAddDirCompletions(pi, "locked/");
      } finally {
        await chmod(locked, 0o700);
      }
    }

    expect(missing).toBeNull();
    expect(unreadable).toBeNull();
  });

  test("includes symlinked directories in completions", async () => {
    const root = await createTempDir();
    const cwd = join(root, "current");
    const target = join(root, "target");
    await mkdir(cwd);
    await mkdir(target);
    await symlink(target, join(cwd, "link"), "dir");

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "")).resolves.toContainEqual({
      value: "link/",
      label: "link/",
    });
  });

  test("clears filesystem completions after shutdown until the next session starts", async () => {
    const firstRoot = await createTempDir();
    const firstCwd = join(firstRoot, "current");
    await mkdir(firstCwd);
    await mkdir(join(firstRoot, "foo"));

    const pi = await createStartedPi(firstCwd);

    await expect(getAddDirCompletions(pi, "../fo")).resolves.toEqual([
      { value: "../foo/", label: "../foo/" },
    ]);

    for (const handler of pi.getEventHandlers("session_shutdown")) {
      await handler({ reason: "quit" });
    }
    await expect(getAddDirCompletions(pi, "../fo")).resolves.toBeNull();

    const secondRoot = await createTempDir();
    const secondCwd = join(secondRoot, "current");
    await mkdir(secondCwd);
    await mkdir(join(secondRoot, "bar"));
    await startSession(pi, secondCwd);

    await expect(getAddDirCompletions(pi, "../ba")).resolves.toEqual([
      { value: "../bar/", label: "../bar/" },
    ]);
  });

  test("completes Windows-native prefixes on Windows", async () => {
    if (process.platform !== "win32") return;

    const root = await createTempDir();
    const cwd = join(root, "current");
    await mkdir(cwd);
    await mkdir(join(root, "foo"));
    await mkdir(join(root, "format"));

    const pi = await createStartedPi(cwd);

    await expect(getAddDirCompletions(pi, "..\\fo")).resolves.toEqual([
      { value: "..\\foo\\", label: "..\\foo\\" },
      { value: "..\\format\\", label: "..\\format\\" },
    ]);
    await expect(getAddDirCompletions(pi, `${root}\\fo`)).resolves.toEqual([
      { value: `${root}\\foo\\`, label: `${root}\\foo\\` },
      { value: `${root}\\format\\`, label: `${root}\\format\\` },
    ]);
  });

  test("adds a real directory, persists canonical state, lists it, and injects agent context", async () => {
    const cwd = await createTempDir();
    const project = join(cwd, "project");
    await mkdir(project);
    const canonicalProject = await realpath(project);
    const pi = await createStartedPi(cwd);

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("./project", ctx);

    expect(notifications).toEqual([
      {
        message: `ディレクトリを追加しました: project: ${canonicalProject}`,
        level: "info",
      },
    ]);
    expect(pi.appendedEntries).toEqual([
      {
        entry: "add-dir-state",
        options: { dirs: [{ name: "project", path: canonicalProject }] },
      },
    ]);

    await pi.commands.get("list-dir")!.handler("", ctx);
    expect(notifications.at(-1)).toEqual({
      message: `- project: ${canonicalProject}`,
      level: "info",
    });

    const sections: Record<string, string> = {};
    await pi.getEventHandlers("before_agent_start")[0]!({
      systemPrompt: "base prompt",
      systemPromptOptions: { sections },
    });
    const expectedContext = [
      "Additional workspace roots registered by the user for this session:",
      `- project: ${canonicalProject}`,
      "",
      "When the user refers to one of the names above, interpret it as the corresponding absolute path.",
      "Use absolute paths when accessing these additional roots.",
    ].join("\n");

    expect(sections.additional_workspace_roots).toBe(expectedContext);

    const forcedOptions = { forceSystemPrompt: "forced prompt", sections: {} };
    await pi.getEventHandlers("before_agent_start")[0]!({
      systemPrompt: "forced prompt",
      systemPromptOptions: forcedOptions,
    });
    expect(forcedOptions.forceSystemPrompt).toBe(`forced prompt\n\n${expectedContext}`);
  });

  test("rejects non-directory paths without mutating state", async () => {
    const cwd = await createTempDir();
    const filePath = join(cwd, "notes.txt");
    await writeFile(filePath, "hello");
    const pi = await createStartedPi(cwd);

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("./notes.txt", ctx);

    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.level).toBe("error");
    expect(notifications[0]?.message).toStartWith("Not a directory:");
    expect(pi.appendedEntries).toEqual([]);
  });

  test.each([
    ["repo name", "ghq", "ghq:ghq"],
    ["org/repo name", "x-motemen/ghq", "ghq:x-motemen/ghq"],
    ["host/org/repo name", "github.com/x-motemen/ghq", "ghq:github.com/x-motemen/ghq"],
    ["nested group name", "gitlab.example/team/group/ghq", "ghq:gitlab.example/team/group/ghq"],
    ["Unicode and punctuation", "会社/調査+用 repo", "ghq:会社/調査+用 repo"],
    ["option-like query", "--help", "ghq:--help"],
  ])("registers a ghq repository by %s", async (_label, query, input) => {
    const cwd = await createTempDir();
    const repo = join(cwd, "github.com", "x-motemen", "ghq");
    await mkdir(repo, { recursive: true });
    const canonicalRepo = await realpath(repo);
    const pi = await createStartedPi(cwd, ghqListExec(query, `${canonicalRepo}\n`));

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler(input, ctx);

    expect(notifications).toEqual([
      {
        message: `ディレクトリを追加しました: ghq: ${canonicalRepo}`,
        level: "info",
      },
    ]);
    expect(pi.appendedEntries).toEqual([
      {
        entry: "add-dir-state",
        options: { dirs: [{ name: "ghq", path: canonicalRepo }] },
      },
    ]);
  });

  test("accepts ghq prefix case-insensitively", async () => {
    const cwd = await createTempDir();
    const repo = join(cwd, "github.com", "x-motemen", "ghq");
    await mkdir(repo, { recursive: true });
    const canonicalRepo = await realpath(repo);
    const pi = await createStartedPi(cwd, ghqListExec("ghq", `${canonicalRepo}\n`));

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("GHQ:ghq", ctx);

    expect(notifications).toEqual([
      {
        message: `ディレクトリを追加しました: ghq: ${canonicalRepo}`,
        level: "info",
      },
    ]);
  });

  test("rejects an empty ghq query before lookup", async () => {
    const cwd = await createTempDir();
    const pi = await createStartedPi(cwd, () => {
      throw new Error("ghq lookup should not run");
    });

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("ghq:   ", ctx);

    expect(notifications).toEqual([
      {
        message: "ghq: の後にリポジトリ名を指定してください。例: /add-dir ghq:<repo>",
        level: "error",
      },
    ]);
    expect(pi.execCalls).toEqual([]);
    expect(pi.appendedEntries).toEqual([]);
  });

  test("does not register a directory when ghq has no matches", async () => {
    const cwd = await createTempDir();
    const pi = await createStartedPi(cwd, ghqListExec("missing", "\n"));

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("ghq:missing", ctx);

    expect(notifications).toEqual([
      {
        message: "既存の ghq リポジトリが見つかりませんでした: missing",
        level: "error",
      },
    ]);
    expect(pi.appendedEntries).toEqual([]);
  });

  test("does not register a directory when ghq has multiple matches", async () => {
    const cwd = await createTempDir();
    const left = join(cwd, "github.com", "left", "ghq");
    const right = join(cwd, "github.com", "right", "ghq");
    await mkdir(left, { recursive: true });
    await mkdir(right, { recursive: true });
    const canonicalLeft = await realpath(left);
    const canonicalRight = await realpath(right);
    const pi = await createStartedPi(
      cwd,
      ghqListExec("ghq", `${canonicalLeft}\n${canonicalRight}\n`),
    );

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("ghq:ghq", ctx);

    expect(notifications).toEqual([
      {
        message: [
          "複数の ghq リポジトリが見つかりました: ghq",
          `- ${canonicalLeft}`,
          `- ${canonicalRight}`,
          "ghq:<org>/<repo> など、より具体的な指定にしてください。",
        ].join("\n"),
        level: "error",
      },
    ]);
    expect(pi.appendedEntries).toEqual([]);
  });

  test("reports ghq command failure and fallback messages without mutating state", async () => {
    const cwd = await createTempDir();
    let mode: "stderr" | "throw-message" | "throw-empty" | "nonzero-empty" = "stderr";
    const pi = await createStartedPi(cwd, () => {
      if (mode === "stderr") return { code: 1, stdout: "", stderr: "ghq stderr" };
      if (mode === "nonzero-empty") return { code: 1, stdout: "", stderr: "" };
      if (mode === "throw-message") throw new Error("ghq not found");
      throw new Error("");
    });

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("ghq:ghq", ctx);
    mode = "throw-message";
    await pi.commands.get("add-dir")!.handler("ghq:ghq", ctx);
    mode = "throw-empty";
    await pi.commands.get("add-dir")!.handler("ghq:ghq", ctx);
    mode = "nonzero-empty";
    await pi.commands.get("add-dir")!.handler("ghq:ghq", ctx);

    expect(pi.execCalls[0]).toEqual({
      command: "ghq",
      args: ["list", "-p", "--exact", "--", "ghq"],
      options: {},
    });
    expect(notifications).toEqual([
      { message: "ghq リポジトリの検索に失敗しました: ghq stderr", level: "error" },
      { message: "ghq リポジトリの検索に失敗しました: ghq not found", level: "error" },
      { message: "ghq リポジトリの検索に失敗しました: ghq list command failed", level: "error" },
      { message: "ghq リポジトリの検索に失敗しました: ghq list command failed", level: "error" },
    ]);
    expect(pi.appendedEntries).toEqual([]);
  });

  test("reports ghq registration failure without leaking through the outer handler", async () => {
    const cwd = await createTempDir();
    const left = join(cwd, "left", "same-name");
    const missing = join(cwd, "missing", "same-name");
    await mkdir(left, { recursive: true });
    const pi = await createStartedPi(cwd, ghqListExec("same-name", `${missing}\n`));

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("left/same-name", ctx);
    await pi.commands.get("add-dir")!.handler("ghq:same-name", ctx);

    expect(notifications.at(-1)?.level).toBe("error");
    expect(notifications.at(-1)?.message).toStartWith(
      `ディレクトリの登録に失敗しました (${missing}):`,
    );
    expect(pi.appendedEntries).toHaveLength(1);
  });

  test("shows usage when add-dir or remove-dir has invalid or empty arguments", async () => {
    const cwd = await createTempDir();
    const pi = await createStartedPi(cwd);
    const { ctx, notifications } = createCommandContext(cwd);

    await pi.commands.get("add-dir")!.handler("", ctx);
    await pi.commands.get("remove-dir")!.handler("", ctx);
    await pi.commands.get("remove-dir")!.handler('"unterminated"', ctx);
    await pi.commands.get("remove-dir")!.handler('"\\u00"', ctx);

    expect(notifications[0]).toEqual({
      message: "使い方: /add-dir <path> または /add-dir ghq:<repo>",
      level: "error",
    });
    expect(notifications[1]).toEqual({
      message: "使い方: /remove-dir <directory-name-or-path>",
      level: "error",
    });
    expect(notifications[2]).toEqual({
      message: "一致する登録ディレクトリがありません: unterminated",
      level: "error",
    });
    expect(notifications[3]).toEqual({
      message: "引用符付きの名前・パスは JSON 文字列で指定してください。",
      level: "error",
    });
  });

  test("does not mutate registered directories when persistence fails", async () => {
    const cwd = await createTempDir();
    const project = join(cwd, "project");
    await mkdir(project);
    const pi = await createStartedPi(cwd);

    pi.appendEntry = () => {
      throw new Error("persist failed");
    };

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("add-dir")!.handler("project", ctx);
    expect(notifications.at(-1)).toEqual({
      message: "persist failed",
      level: "error",
    });

    await pi.commands.get("list-dir")!.handler("", ctx);
    expect(notifications.at(-1)).toEqual({
      message: "追加ディレクトリは登録されていません。",
      level: "info",
    });
  });

  test("disambiguates duplicate basenames, skips occupied suffixes, deduplicates by path, and removes JSON-quoted names", async () => {
    const cwd = await createTempDir();
    const left = join(cwd, "left", "same-name");
    const right = join(cwd, "right", "same-name");
    const occupied = join(cwd, "same-name-2");
    const spaced = join(cwd, "space in name");
    await mkdir(left, { recursive: true });
    await mkdir(right, { recursive: true });
    await mkdir(occupied);
    await mkdir(spaced);
    const canonicalLeft = await realpath(left);
    const canonicalRight = await realpath(right);
    const canonicalOccupied = await realpath(occupied);
    const canonicalSpaced = await realpath(spaced);
    const pi = await createStartedPi(cwd, ghqListExec("same-name", `${canonicalRight}\n`));
    const { ctx, notifications } = createCommandContext(cwd);

    await pi.commands.get("add-dir")!.handler("left/same-name", ctx);
    await pi.commands.get("add-dir")!.handler("same-name-2", ctx);
    await pi.commands.get("add-dir")!.handler("ghq:same-name", ctx);
    expect(notifications.at(-1)).toEqual({
      message: `ディレクトリを追加しました: same-name-3: ${canonicalRight}`,
      level: "info",
    });
    expect(pi.appendedEntries.at(-1)).toEqual({
      entry: "add-dir-state",
      options: {
        dirs: [
          { name: "same-name", path: canonicalLeft },
          { name: "same-name-2", path: canonicalOccupied },
          { name: "same-name-3", path: canonicalRight },
        ],
      },
    });

    await pi.commands.get("add-dir")!.handler("right/same-name", ctx);
    expect(notifications.at(-1)?.message).toBe(
      `すでに登録済みです: same-name-3: ${canonicalRight}`,
    );

    await pi.commands.get("add-dir")!.handler(spaced, ctx);
    expect(notifications.at(-1)?.message).toBe(
      `ディレクトリを追加しました: space in name: ${canonicalSpaced}`,
    );
    await pi.commands.get("remove-dir")!.handler(JSON.stringify("space in name"), ctx);
    await pi.commands.get("remove-dir")!.handler("same-name-3", ctx);
    await pi.commands.get("list-dir")!.handler("", ctx);
    expect(notifications.at(-1)?.message).toBe(
      `- same-name: ${canonicalLeft}\n- same-name-2: ${canonicalOccupied}`,
    );
    await expect(stat(right)).resolves.toBeTruthy();
  });

  test("removes by name or path, suppresses notifications when hasUI is false, and updates on session_tree", async () => {
    const cwd = await createTempDir();
    const alpha = join(cwd, "alpha");
    const beta = join(cwd, "beta");
    const plainFile = join(cwd, "plain.txt");
    await mkdir(alpha);
    await mkdir(beta);
    await writeFile(plainFile, "file");
    const canonicalAlpha = await realpath(alpha);
    const canonicalBeta = await realpath(beta);
    const missingPermanent = join(cwd, "missing-permanent");

    const pi = setup();
    await startSession(pi, cwd, [
      {
        type: "custom",
        customType: "different",
        data: { dirs: [{ name: "ignored", path: canonicalAlpha }] },
      },
      {
        type: "custom",
        customType: "add-dir-state",
        data: {
          dirs: [
            null,
            { name: "alpha", path: canonicalAlpha },
            { name: "bad" },
            { name: "file", path: plainFile },
            { name: "missing", path: missingPermanent },
          ],
        },
      },
    ]);

    const { ctx, notifications } = createCommandContext(cwd);
    await pi.commands.get("list-dir")!.handler("", ctx);
    expect(notifications.at(-1)).toEqual({
      message: [`- alpha: ${canonicalAlpha}`, `- missing: ${missingPermanent}`].join("\n"),
      level: "info",
    });

    const headless = createCommandContext(cwd, false);
    await pi.commands.get("remove-dir")!.handler(canonicalAlpha, headless.ctx);
    expect(headless.notifications).toEqual([]);

    for (const handler of pi.getEventHandlers("session_tree")) {
      await handler(
        {},
        {
          cwd,
          sessionManager: {
            getBranch: () => [
              {
                type: "custom",
                customType: "add-dir-state",
                data: { dirs: [{ name: "beta", path: canonicalBeta }] },
              },
            ],
          },
        },
      );
    }

    await pi.commands.get("list-dir")!.handler("", ctx);
    expect(notifications.at(-1)).toEqual({
      message: `- beta: ${canonicalBeta}`,
      level: "info",
    });
  });
});
