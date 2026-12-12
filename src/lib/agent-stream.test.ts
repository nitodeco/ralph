import { afterEach, expect, test } from "bun:test";
import { AgentRunner, runAgentWithPrompt } from "./agent.ts";
import { parseStreamJsonLine } from "./agent-stream.ts";
import { createCompletionDetector } from "./completion-detector.ts";
import { AGENT_COMMANDS } from "./services/config/constants.ts";

const originalCommand = AGENT_COMMANDS.codex;
afterEach(() => {
  AGENT_COMMANDS.codex = originalCommand;
});

test("Codex completed agent messages are retained and tool output is ignored", () => {
  expect(
    parseStreamJsonLine(
      '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}',
    ),
  ).toBe("answer");
  expect(
    parseStreamJsonLine(
      '{"type":"item.completed","item":{"type":"command_execution","text":"tool"}}',
    ),
  ).toBeNull();
});

test("assistant output includes all text blocks and skips other content", () => {
  expect(
    parseStreamJsonLine(
      '{"type":"assistant","message":{"content":[{"type":"text","text":"ab"},{"type":"tool_use"},{"type":"text","text":"cd"}]}}',
    ),
  ).toBe("abcd");
});

test("generation preserves split UTF-8 bytes and rejects failed agents", async () => {
  AGENT_COMMANDS.codex = [
    "/bin/sh",
    "-c",
    String.raw`printf '\342'; sleep 0.05; printf '\202\254'`,
  ];
  expect(await runAgentWithPrompt({ agentType: "codex", prompt: "fixture" }).promise).toBe("€");
  AGENT_COMMANDS.codex = ["/bin/sh", "-c", "echo partial; exit 1"];
  await expect(
    runAgentWithPrompt({ agentType: "codex", prompt: "fixture" }).promise,
  ).rejects.toThrow("code 1");
});

test("tool output cannot declare completion", async () => {
  AGENT_COMMANDS.codex = ["/bin/echo"];
  const result = await new AgentRunner({
    agentType: "codex",
    onOutput: () => {},
    maxRetries: 0,
  }).run(
    '{"type":"item.completed","item":{"type":"command_execution","text":"<promise>COMPLETE</promise>"}}',
  );
  expect(result.isComplete).toBe(false);
});

test("chunk overlap cannot manufacture a repeated marker", () => {
  const detector = createCompletionDetector("abab");
  detector.feed("ab");
  detector.feed("x");
  expect(detector.isComplete()).toBe(false);
});

test("the runner detects completion before truncating its retained output", async () => {
  AGENT_COMMANDS.codex = ["/bin/echo"];
  const result = await new AgentRunner({
    agentType: "codex",
    onOutput: () => {},
    maxRetries: 0,
    maxOutputBufferBytes: 100,
  }).run("a".repeat(200) + "<promise>COMPLETE</promise>" + "b".repeat(200));
  expect(result.isComplete).toBe(true);
  expect(Buffer.byteLength(result.output)).toBe(100);
  expect(result.output).not.toContain("COMPLETE");
});
