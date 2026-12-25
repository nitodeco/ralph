---
title: Common Settings
description: Detailed explanations of commonly used Ralph configuration options including agent selection, timeout tuning, retry behavior, notification methods, and memory management settings.
sidebar:
  order: 2
  label: Common Settings
---

# Common Settings

This page explains the most commonly adjusted Ralph configuration options in detail.

## Agent Selection

The `agent` setting determines which AI coding agent Ralph orchestrates.

```json
{
  "agent": "grok"
}
```

### Grok Build (formerly Cursor CLI)

```json
{
  "agent": "grok"
}
```

- Most common choice
- Requires the [Grok Build CLI](https://docs.x.ai/build/overview) to be installed and signed in (`grok login`)
- Agent runs as `grok --always-approve --output-format stream-json -p <prompt>`
- Run `grok models` to see the model IDs you can set as `model`
- Configs that still use `"agent": "cursor"` keep working: Ralph treats `cursor` as an alias for `grok` and rewrites the config file to `"grok"` the next time it loads it

### Claude Code

```json
{
  "agent": "claude"
}
```

- Anthropic's Claude Code CLI
- Requires [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installation
- Agent runs as `claude` command

### Codex

```json
{
  "agent": "codex"
}
```

- OpenAI's Codex CLI
- Requires [Codex CLI](https://github.com/openai/codex) installation
- Agent runs as `codex` command

### Antigravity

```json
{
  "agent": "agy"
}
```

- Google's Antigravity CLI
- Requires [Antigravity CLI](https://antigravity.google) installation and a signed-in account (`agy login`)
- Agent runs as `agy` command in print mode with `--output-format stream-json`
- Models are discovered with `agy models`; set one with `"model": "<id>"` or via the model picker

### OpenCode

```json
{
  "agent": "opencode"
}
```

- The open source [OpenCode](https://opencode.ai) CLI
- Requires OpenCode installation and at least one configured provider (`opencode auth login`)
- Agent runs as `opencode run --format json --auto`, so permissions that are not explicitly denied in your OpenCode config are auto-approved
- Models use the `provider/model` format (for example `"model": "anthropic/claude-sonnet-4-5"`) and are discovered with `opencode models`; without a model, OpenCode uses its own configured default

### T3 Code

```json
{
  "agent": "t3",
  "model": "claudeAgent/claude-sonnet-4-5"
}
```

- Runs each iteration as a [T3 Code](https://t3.codes) thread through the `t3` CLI: `t3 thread start --wait --json . <prompt>`
- Requires the T3 Code desktop app or `t3 serve` to be running, and the directory you run Ralph in must belong to a T3 Code project (`t3 project add .`)
- Models use the `<provider>/<model>` format, where `<provider>` is a T3 Code provider instance id (for example `claudeAgent`); Ralph passes them as `--provider` and `--model`. Run `t3 thread configure <thread>` on an existing thread to see the ids it uses. Without a model, the project's default model is used
- `t3 thread start --wait` prints the agent's reply only when the run finishes, so stuck detection (`stuckThresholdMs`) is skipped for T3 Code; `agentTimeoutMs` still applies
- Stopping Ralph stops the `t3` CLI, not the thread on the T3 Code server; stop a run that is still going from T3 Code itself

## Timeout Configuration

### Agent Timeout

```json
{
  "agentTimeoutMs": 1800000
}
```

Maximum time for a single iteration. Default is 30 minutes (1,800,000 ms).

**Recommendations:**

- Simple tasks: 10-15 minutes (600,000-900,000 ms)
- Complex tasks: 30-45 minutes (1,800,000-2,700,000 ms)
- Tasks with builds/tests: 45-60 minutes (2,700,000-3,600,000 ms)

### Stuck Threshold

```json
{
  "stuckThresholdMs": 300000
}
```

Time without agent output before considering it stuck. Default is 5 minutes.

If the agent produces no output for this duration, Ralph triggers a retry with "stuck" context.

**Recommendations:**

- Most projects: 5 minutes (300,000 ms)
- Large builds: 10-15 minutes (600,000-900,000 ms)

### Max Runtime

```json
{
  "maxRuntimeMs": 0
}
```

Maximum total session runtime. 0 means unlimited.

Set this to prevent runaway sessions:

```json
{
  "maxRuntimeMs": 28800000
}
```

This limits sessions to 8 hours.

## Retry Configuration

### Max Retries

```json
{
  "maxRetries": 3
}
```

Maximum retry attempts when an iteration fails. After this many failures on the same task, Ralph moves on or stops.

### Retry Delay

```json
{
  "retryDelayMs": 5000
}
```

Delay between retries in milliseconds. This gives the system time to settle and avoids hammering the agent.

## Notifications

### System Notifications

```json
{
  "notifications": {
    "systemNotification": true
  }
}
```

Enables OS-level notifications when a session completes. Useful when running in background mode.

### Webhook Notifications

```json
{
  "notifications": {
    "webhookUrl": "https://hooks.slack.com/services/..."
  }
}
```

Sends a POST request to the webhook URL on session completion. Works with Slack, Discord, or any webhook receiver.

### Marker Files

```json
{
  "notifications": {
    "markerFilePath": ".ralph/complete.marker"
  }
}
```

Creates a file at the specified path when the session completes. Useful for external monitoring or scripting.

## Memory Management

### Output Buffer

```json
{
  "memory": {
    "maxOutputBufferBytes": 5242880
  }
}
```

Maximum size of buffered agent output. Default is 5 MB. Increase for verbose agents.

### Memory Warning

```json
{
  "memory": {
    "memoryWarningThresholdMb": 500
  }
}
```

Ralph warns when process memory exceeds this threshold.

### Memory Threshold

```json
{
  "memory": {
    "memoryThresholdMb": 1024
  }
}
```

Ralph automatically stops sessions when process memory (RSS) exceeds this threshold. Default is 1024 MB. Sessions stopped due to memory threshold exit with code 137.

This prevents runaway sessions from consuming excessive system resources. Set a higher value for memory-intensive projects or a lower value for resource-constrained environments.

## Environment-Specific Configs

### Development

```json
{
  "maxRetries": 5,
  "agentTimeoutMs": 3600000,
  "notifications": {
    "systemNotification": true
  }
}
```

More retries and longer timeouts for iterative development.

### CI/CD

```json
{
  "maxRetries": 2,
  "agentTimeoutMs": 1200000,
  "maxRuntimeMs": 3600000
}
```

Stricter limits for automated environments.

## Next Steps

- [GitHub Integration](/docs/github-integration/setup/) — Configure GitHub features
- [Troubleshooting](/docs/troubleshooting/common-issues/) — Common configuration issues
