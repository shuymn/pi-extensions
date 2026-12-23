import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

test("Pi loads only the minimal extensions package without skills or prompt templates", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-package-resources-"));
  const previousHome = process.env.HOME;
  // Pi also discovers ~/.agents/skills independently of agentDir.
  process.env.HOME = dir;
  try {
    const loader = new DefaultResourceLoader({
      cwd: dir,
      agentDir: dir,
      settingsManager: SettingsManager.inMemory({ packages: [dirname(import.meta.dir)] }),
      noContextFiles: true,
      noThemes: true,
    });
    await loader.reload();
    const loaded = loader.getExtensions();
    expect(loaded.errors).toEqual([]);
    const names = loaded.extensions
      .map((extension) => extension.path)
      .filter((path) => path.includes("/extensions/"))
      .map((path) => path.split("/extensions/")[1])
      .sort();
    expect(names).toEqual(["add-dir/index.ts", "statusline/index.ts"]);
    expect(loader.getSkills().skills).toEqual([]);
    expect(loader.getPrompts().prompts).toEqual([]);
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(dir, { recursive: true, force: true });
  }
});
