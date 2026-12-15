import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { localCliEnvironment } from "../app/discover-executable";

type LoginMessage = {
  id?: number;
  error?: { message: string };
  result?: { type: string; loginId: string; authUrl: string };
  method?: string;
  params?: { loginId: string; success: boolean; error?: string };
};

/** Codex owns its existing account store and the OAuth callback. */
export async function signInCodex(
  executable: string,
  openBrowser: (url: string) => Promise<void>,
  timeoutMs = 10 * 60_000,
) {
  const env = await localCliEnvironment(executable);
  const timeout = AbortSignal.timeout(timeoutMs);
  const child = spawn(executable, ["app-server"], {
    env,
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
    signal: timeout,
  });
  const lines = createInterface({ input: child.stdout });
  const messages = lines[Symbol.asyncIterator]();
  const send = (message: object) =>
    new Promise<void>((resolve, reject) => {
      child.stdin.write(JSON.stringify(message) + "\n", error => (error ? reject(error) : resolve()));
    });
  const receive = async (matches: (message: LoginMessage) => boolean) => {
    for (;;) {
      const { value, done } = await messages.next();
      if (done) throw new Error("Codex app-server closed the login connection");
      const message = JSON.parse(value) as LoginMessage;
      if (!matches(message)) continue;
      if (message.error) throw new Error(message.error.message);
      return message;
    }
  };
  const exited = once(child, "exit").then(([code, signal]) => {
    throw new Error(`Codex app-server exited during sign-in (${code ?? signal})`);
  });
  const authenticate = async () => {
    await send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "openkino", title: "OpenKino", version: "1.0.0" } },
    });
    await receive(message => message.id === 1);
    await send({ method: "initialized" });
    await send({ id: 2, method: "account/login/start", params: { type: "chatgpt" } });
    const { result } = await receive(message => message.id === 2);
    if (result?.type !== "chatgpt" || !result.loginId)
      throw new Error("Codex app-server did not start browser sign-in");
    const url = new URL(result.authUrl);
    if (
      url.protocol !== "https:" ||
      !["auth.openai.com", "chatgpt.com"].includes(url.hostname) ||
      url.username ||
      url.password
    ) {
      throw new Error("Codex app-server returned an unexpected sign-in origin");
    }
    await openBrowser(url.href);
    const { params } = await receive(
      message => message.method === "account/login/completed" && message.params?.loginId === result.loginId,
    );
    if (!params!.success) throw new Error(params!.error ?? "Codex sign-in was not completed");
  };
  try {
    await Promise.race([authenticate(), exited]);
  } catch (error) {
    if (timeout.aborted) throw new Error("等待 Codex 浏览器登录超时");
    throw error;
  } finally {
    lines.close();
    child.kill();
  }
}
