import { spawn } from "node:child_process";
import { expect, test, vi } from "vitest";
import { signInCodex } from "../apps/desktop/main/agent/codex-sign-in";
import { signInClaude } from "../apps/desktop/main/agent/claude-sign-in";
import { createAgentChatService } from "../apps/desktop/main/agent/ipc-hub";
import { ChatStore } from "../apps/desktop/main/agent/chat-store";

vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
vi.mock("../apps/desktop/main/app/discover-executable", async importOriginal => ({
  ...(await importOriginal<typeof import("../apps/desktop/main/app/discover-executable")>()),
  localCliEnvironment: async () => process.env,
}));
vi.mock("../apps/desktop/main/agent/claude-launch", () => ({
  claudeLaunchEnvironment: async () => ({ CLAUDE_CONFIG_DIR: "/claude-profile" }),
}));

test("Claude Code runs its official browser login without opening Terminal", async () => {
  const original = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  vi.mocked(spawn).mockImplementationOnce((_executable, _args, options) =>
    original.spawn(process.execPath, ["-e", "process.exit(0)"], options),
  );

  await signInClaude("claude", 15_000);

  expect(spawn).toHaveBeenCalledWith(
    "claude",
    ["auth", "login", "--claudeai"],
    expect.objectContaining({
      windowsHide: true,
      stdio: "ignore",
      env: expect.objectContaining({ CLAUDE_CONFIG_DIR: "/claude-profile" }),
    }),
  );
}, 20_000);

test.runIf(process.platform !== "win32")(
  "Claude sign-in timeout also terminates the launcher process group",
  async () => {
    const original = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    let launcherPid: number | undefined;
    vi.mocked(spawn).mockImplementationOnce((_executable, _args, options) => {
      const launcher = original.spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], options);
      launcherPid = launcher.pid;
      return launcher;
    });
    const kill = vi.spyOn(process, "kill");
    try {
      await expect(signInClaude("claude", 250)).rejects.toThrow("Claude Code browser sign-in timed out");
      expect(launcherPid).toBeTypeOf("number");
      expect(kill).toHaveBeenCalledWith(-launcherPid!, "SIGTERM");
    } finally {
      kill.mockRestore();
    }
  },
);

test("Codex signs in with the browser and waits for the matching app-server receipt", async () => {
  const original = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  vi.mocked(spawn).mockImplementationOnce((_executable, _args, options) =>
    original.spawn(
      process.execPath,
      [
        "-e",
        `
    const print = message => console.log(JSON.stringify(message));
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const request = JSON.parse(line);
      if (request.method === "initialize") print({ id: request.id, result: {} });
      if (request.method === "account/login/start") {
        if (request.params.type !== "chatgpt") process.exit(1);
        print({ id: request.id, result: { type: "chatgpt", loginId: "current", authUrl: "https://auth.openai.com/authorize" } });
        print({ method: "account/login/completed", params: { loginId: "prior", success: false } });
        print({ method: "account/login/completed", params: { loginId: "current", success: true } });
      }
    });
  `,
      ],
      options,
    ),
  );
  const openBrowser = vi.fn(async () => {});

  await signInCodex("codex", openBrowser, 15_000);

  expect(spawn).toHaveBeenCalledWith(
    "codex",
    ["app-server"],
    expect.objectContaining({ windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }),
  );
  expect(openBrowser).toHaveBeenCalledExactlyOnceWith("https://auth.openai.com/authorize");
}, 20_000);

test("settings and chat sign-in share one authorization per local agent until it settles", async () => {
  let finish!: () => void;
  const signIn = vi.fn(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  const service = createAgentChatService({
    chats: new ChatStore("unused"),
    currentProjectId: () => "project",
    createRuntime: () => {
      throw new Error("sign-in should not start an Agent chat");
    },
    turnContext: async () => ({}),
    signIn,
  });

  const first = service.signInSource("codex-local");
  const duplicate = service.signInSource("codex-local", true);
  expect(duplicate).toBe(first);
  await Promise.resolve();
  expect(signIn).toHaveBeenCalledTimes(1);
  finish();
  await first;

  const next = service.signInSource("codex-local", true);
  await Promise.resolve();
  expect(signIn).toHaveBeenLastCalledWith("codex-local", true);
  finish();
  await next;
});
