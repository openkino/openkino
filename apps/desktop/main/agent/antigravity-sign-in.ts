import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { client, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import { antigravityAcpArgs, antigravityEnvironment } from "./antigravity-executable";

/** agy has no login subcommand; its ACP authenticate opens the Google sign-in in the browser and answers once the
 * user finishes. The login lands in OpenKino's own Gemini directory, which every OpenKino agy run reads. */
export async function signInAntigravity(executable: string, switchAccount = false, timeoutMs = 10 * 60_000) {
  const child = spawn(executable, antigravityAcpArgs(), {
    env: await antigravityEnvironment(executable),
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  });
  const exited = new Promise<never>((_, reject) => {
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`Antigravity CLI 登录进程退出（退出码 ${code}）`)));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("等待浏览器登录超时")), timeoutMs);
  });
  try {
    const connection = client({ name: "openkino-agent" } as any).connect(
      ndJsonStream(Writable.toWeb(child.stdin!) as any, Readable.toWeb(child.stdout!) as any),
    );
    const run = async () => {
      await connection.agent.request(methods.agent.initialize, {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "openkino-agent", version: "1.0.0" },
      });
      // ACP logout clears agy's stored Google login (shared with the terminal agy), so the browser sign-in can pick another account.
      if (switchAccount) await connection.agent.request(methods.agent.logout, {});
      await connection.agent.request(methods.agent.authenticate, { methodId: "oauth-personal" });
    };
    await Promise.race([run(), exited, timeout]);
  } finally {
    clearTimeout(timer);
    child.removeAllListeners("exit");
    child.kill();
  }
}
