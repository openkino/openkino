import { spawn } from "node:child_process";
import { createServer } from "vite";
import electron from "electron";
import { buildElectron } from "./build/build-electron.mjs";
await buildElectron({ development: true });
const server = await createServer();
await server.listen();
server.printUrls();
const child = spawn(electron, ["."], {
  env: { ...process.env, VITE_DEV_SERVER_URL: "http://127.0.0.1:5178" },
  stdio: "inherit",
});
child.on("exit", async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
