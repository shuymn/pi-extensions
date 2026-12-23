import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  getSystemMessageText,
  InMemoryCredentialStore,
  InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionUIContext,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

test("WHEN /add-dir registers a workspace root, real Pi 1.10 agent turns SHALL patch the structured system prompt section and follow branch tree navigation", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "add-dir-pi-")));
  const cwd = join(root, "main-project");
  const extra = join(root, "extra-repo");
  mkdirSync(cwd);
  mkdirSync(extra);

  let session: AgentSession | undefined;
  const dispatchedSystemTexts: string[] = [];
  const notifications: Array<{ message: string; type?: string }> = [];
  const errors: string[] = [];

  try {
    const settingsManager = SettingsManager.inMemory({
      compaction: { enabled: false },
      retry: { enabled: false },
    });
    const modelRuntime = await ModelRuntime.create({
      credentials: new InMemoryCredentialStore(),
      modelsStore: new InMemoryModelsStore(),
      modelsPath: null,
      refreshOnCreate: false,
    });
    await modelRuntime.setRuntimeApiKey("openai", "offline-fixture-only");
    const model = modelRuntime.getModel("openai", "gpt-6.3-astra")!;
    expect(model).toBeDefined();

    modelRuntime.getProvider(model.provider)!.streamSimple = (dispatchedModel, context) => {
      const systemText = context.messages
        .filter((message) => message.role === "system")
        .map(getSystemMessageText)
        .filter(Boolean)
        .join("\n\n");
      dispatchedSystemTexts.push(systemText);

      const stream = createAssistantMessageEventStream();
      const response = {
        ...fauxAssistantMessage("Offline reply."),
        api: dispatchedModel.api,
        provider: dispatchedModel.provider,
        model: dispatchedModel.id,
      };
      stream.push({ type: "done", reason: "stop", message: response });
      stream.end();
      return stream;
    };

    const loader = new DefaultResourceLoader({
      cwd,
      agentDir: root,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      additionalExtensionPaths: [
        fileURLToPath(new URL("../extensions/add-dir/index.ts", import.meta.url)),
      ],
    });
    await loader.reload();
    expect(loader.getExtensions().errors).toEqual([]);

    ({ session } = await createAgentSession({
      cwd,
      agentDir: root,
      settingsManager,
      modelRuntime,
      model,
      thinkingLevel: "medium",
      sessionManager: SessionManager.inMemory(cwd),
      resourceLoader: loader,
      tools: [],
    }));

    const baseUI = session.extensionRunner.getUIContext();
    const ui: ExtensionUIContext = {
      ...baseUI,
      notify(message, type) {
        notifications.push({ message, type });
      },
    };
    await session.bindExtensions({
      mode: "tui",
      uiContext: ui,
      onError: (event) => errors.push(event.error),
    });
    expect(errors).toEqual([]);

    await session.prompt("First turn before /add-dir.");
    await session.waitForIdle();
    const beforeAddLeafId = session.sessionManager.getLeafId()!;
    expect(dispatchedSystemTexts[0]).not.toContain("<additional_workspace_roots>");

    await session.prompt(`/add-dir ${extra}`);
    expect(notifications.at(-1)?.message).toContain(`extra-repo: ${extra}`);

    await session.prompt("Second turn with /add-dir.");
    await session.waitForIdle();
    expect(dispatchedSystemTexts[1]).toContain("<additional_workspace_roots>");
    expect(dispatchedSystemTexts[1]).toContain(
      `Additional workspace roots registered by the user for this session:\n- extra-repo: ${extra}`,
    );

    await session.navigateTree(beforeAddLeafId);
    await session.prompt("Turn on earlier branch.");
    await session.waitForIdle();
    expect(dispatchedSystemTexts[2]).not.toContain("<additional_workspace_roots>");
    expect(errors).toEqual([]);
  } finally {
    session?.dispose();
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);
