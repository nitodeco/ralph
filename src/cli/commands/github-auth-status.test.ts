import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { bootstrapTestServices, teardownTestServices } from "@/lib/services/bootstrap.ts";
import { printAuthStatus } from "./auth.ts";
import { printGitHubConfig } from "./github.ts";

afterEach(() => {
  mock.restore();
  teardownTestServices();
});

const oauth = {
  accessToken: "fixture-access",
  refreshToken: "fixture-refresh",
  tokenType: "bearer",
  scope: "fixture-scope",
  createdAt: "fixture-created",
  expiresAt: "2001-01-01T00:00:00Z",
};

test.each([
  { method: "oauth", github: { oauth, token: "abcd-fixture-pat-wxyz" } },
  { method: "pat", github: { token: "abcd-fixture-pat-wxyz" } },
  { method: null, github: {} },
])("status only reports credential presence for $method", ({ method, github }) => {
  bootstrapTestServices({ config: { get: () => ({ agent: "cursor", gitProvider: { github } }) } });
  const log = spyOn(console, "log").mockImplementation(() => {});

  for (const print of [printAuthStatus, printGitHubConfig]) {
    log.mockClear();
    print("test", true);
    const [[json] = []] = log.mock.calls;
    const status = JSON.parse(json);
    expect(status).toEqual(
      print === printAuthStatus
        ? { authenticated: method !== null, method }
        : {
            authMethod: method,
            configured: method !== null,
            autoCreatePr: false,
            prDraft: true,
            prLabels: [],
            prReviewers: [],
          },
    );
    print("test", false);
    const output = log.mock.calls.flat().join("\n");
    expect(output).not.toMatch(/abcd|wxyz|fixture-|2001-01-01/);

    if (method === "oauth" && print === printAuthStatus) {
      expect(output).toContain("expired");
    }
  }
});
