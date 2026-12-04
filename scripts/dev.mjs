import { watch } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
let server,
  changing = false,
  queued = false;
async function rebuild() {
  if (changing) {
    queued = true;
    return;
  }
  changing = true;
  const builder = spawn(process.execPath, ["scripts/build.mjs"], {
    stdio: "inherit",
  });
  if ((await once(builder, "exit"))[0] === 0) {
    if (server && !server.exitCode) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    server = spawn(
      process.execPath,
      ["--env-file-if-exists=.env", "scripts/local.mjs"],
      { stdio: "inherit" },
    );
  }
  changing = false;
  if (queued) {
    queued = false;
    rebuild();
  }
}
await rebuild();
let timer;
for (const dir of ["src", "public"])
  watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 250);
  });
process.on("SIGINT", () => {
  server?.kill();
  process.exit();
});
