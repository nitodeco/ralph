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

test("agy agent response deltas are retained and other events are ignored", () => {
  expect(
    parseStreamJsonLine(
      '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"hello"}}',
    ),
  ).toBe("hello");
  expect(
    parseStreamJsonLine(
      '{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"run_command","text_delta":"<promise>COMPLETE</promise>"}}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine(
      '{"event":"init","conversation_id":"abc","init":{"model":"gemini-4-neon-low"}}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine('{"event":"result","result":{"status":"SUCCESS","response":"hello\\n"}}'),
  ).toBeNull();
});

test("agy runs detect the completion marker from streamed response deltas", async () => {
  const originalAgyCommand = AGENT_COMMANDS.agy;

  AGENT_COMMANDS.agy = [
    "/bin/sh",
    "-c",
    '[ "$1" = "--print" ] && printf "%s\\n" "$2"',
    "agy-fixture",
  ];

  try {
    const result = await new AgentRunner({
      agentType: "agy",
      onOutput: () => {},
      maxRetries: 0,
    }).run(
      '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"<promise>COMPLETE</promise>"}}',
    );

    expect(result.isComplete).toBe(true);
  } finally {
    AGENT_COMMANDS.agy = originalAgyCommand;
  }
});

test("opencode text parts are retained and other events are ignored", () => {
  expect(
    parseStreamJsonLine(
      '{"type":"text","timestamp":1,"sessionID":"ses_1","part":{"id":"prt_1","type":"text","text":"hello","time":{"start":1,"end":2}}}',
    ),
  ).toBe("hello");
  expect(
    parseStreamJsonLine(
      '{"type":"step_start","timestamp":1,"sessionID":"ses_1","part":{"id":"prt_2","type":"step-start"}}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine(
      '{"type":"tool_use","timestamp":1,"sessionID":"ses_1","part":{"id":"prt_3","type":"tool","tool":"bash","state":{"status":"completed","output":"<promise>COMPLETE</promise>"}}}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine(
      '{"type":"step_finish","timestamp":1,"sessionID":"ses_1","part":{"id":"prt_4","type":"step-finish","reason":"stop"}}',
    ),
  ).toBeNull();
});

test("opencode runs detect the completion marker from streamed text parts", async () => {
  const originalOpencodeCommand = AGENT_COMMANDS.opencode;

  AGENT_COMMANDS.opencode = ["/bin/sh", "-c", 'printf "%s\\n" "$1"', "opencode-fixture"];

  try {
    const result = await new AgentRunner({
      agentType: "opencode",
      onOutput: () => {},
      maxRetries: 0,
    }).run('{"type":"text","part":{"type":"text","text":"<promise>COMPLETE</promise>"}}');

    expect(result.isComplete).toBe(true);
  } finally {
    AGENT_COMMANDS.opencode = originalOpencodeCommand;
  }
});

test("T3 Code thread results return the reply when completed and the error otherwise", () => {
  expect(
    parseStreamJsonLine(
      '{"threadId":"mcp:1","runId":"run:1","status":"completed","reply":"done","error":null}',
    ),
  ).toBe("done");
  expect(
    parseStreamJsonLine(
      '{"threadId":"mcp:1","runId":"run:1","status":"failed","reply":null,"error":"Provider crashed"}',
    ),
  ).toBe("Provider crashed");
  expect(
    parseStreamJsonLine(
      '{"threadId":"mcp:1","runId":"run:1","status":"completed","reply":"","error":null}',
    ),
  ).toBeNull();
});

test("T3 Code runs detect the completion marker without being killed as stuck", async () => {
  const originalT3Command = AGENT_COMMANDS.t3;

  AGENT_COMMANDS.t3 = ["/bin/sh", "-c", 'sleep 0.5; printf "%s\\n" "$2"', "t3-fixture"];

  try {
    const result = await new AgentRunner({
      agentType: "t3",
      onOutput: () => {},
      maxRetries: 0,
      stuckThresholdMs: 100,
    }).run(
      '{"threadId":"mcp:1","runId":"run:1","status":"completed","reply":"<promise>COMPLETE</promise>","error":null}',
    );

    expect(result.isComplete).toBe(true);
    expect(result.success).toBe(true);
  } finally {
    AGENT_COMMANDS.t3 = originalT3Command;
  }
});

test("Grok Build stream-json keeps assistant text and the final result and drops thinking deltas", () => {
  expect(
    parseStreamJsonLine(
      '{"type":"system","subtype":"init","apiKeySource":"login","model":"grok-4.7","session_id":"fixture"}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine(
      '{"type":"thinking","subtype":"delta","text":"plan","session_id":"fixture"}',
    ),
  ).toBeNull();
  expect(
    parseStreamJsonLine(
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"OK"}]},"session_id":"fixture"}',
    ),
  ).toBe("OK");
  expect(
    parseStreamJsonLine(
      '{"type":"result","subtype":"success","is_error":false,"result":"OK","session_id":"fixture"}',
    ),
  ).toBe("OK");
});
