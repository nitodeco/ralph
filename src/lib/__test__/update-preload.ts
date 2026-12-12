import { execFileSync } from "node:child_process";

if (!process.execPath.includes("bun") || process.env.RALPH_INSTALL_DIR !== process.env.HOME) {
  throw new Error("Update tests require an isolated Bun installation target");
}

const originalFetch = globalThis.fetch;
const fixtureVersion = "999.0.0";
const originalGroup = execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], {
  encoding: "utf8",
}).trim();
const fixtureBinary = [
  "#!/bin/sh",
  "test -t 0 && test -t 1 || exit 2",
  `test "$(ps -o pgid= -p $$)" -eq ${originalGroup} || exit 3`,
  'test -z "$1" || exit 4',
  "echo replacement-ready",
  "exit 17",
].join("\n");

Object.assign(globalThis, {
  fetch: async (request: Parameters<typeof fetch>[0], options?: RequestInit) => {
    const url = String(request);

    if (url.endsWith("/releases/latest")) {
      return Response.json({ tag_name: fixtureVersion });
    }

    if (url.includes(`/releases/download/${fixtureVersion}/`)) {
      return new Response(fixtureBinary);
    }

    return originalFetch(request, options);
  },
});
