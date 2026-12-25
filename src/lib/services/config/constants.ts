import type {
  AgentType,
  LegacyAgentName,
  BranchModeConfig,
  GitProviderConfig,
  RalphConfig,
  VerificationConfig,
} from "./types.ts";

export const DEFAULTS = {
  agent: "grok" as const,
  agentTimeoutMs: 30 * 60 * 1000,
  enableGcHints: true,
  iterationDelayMs: 2000,
  iterations: 10,
  learningEnabled: true,
  maxDecompositionsPerTask: 2,
  maxOutputBufferBytes: 5 * 1024 * 1024,
  maxRetries: 3,
  memoryThresholdMb: 1024,
  memoryWarningThresholdMb: 500,
  retryDelayMs: 5000,
  retryWithContext: true,
  stuckThresholdMs: 5 * 60 * 1000,
} as const;

const DEFAULT_VERIFICATION: VerificationConfig = {
  enabled: false,
  failOnWarning: false,
};

const DEFAULT_BRANCH_MODE: BranchModeConfig = {
  branchPrefix: "ralph",
  enabled: false,
  pushAfterCommit: true,
  returnToBaseBranch: true,
};

const DEFAULT_GIT_PROVIDER: GitProviderConfig = {
  autoCreatePr: false,
  prDraft: true,
};

export const CONFIG_DEFAULTS: Required<
  Omit<
    RalphConfig,
    "lastUpdateCheck" | "skipVersion" | "hasAcknowledgedWarning" | "logFilePath" | "model"
  >
> &
  Pick<RalphConfig, "model"> = {
  agent: DEFAULTS.agent,
  model: undefined,
  agentTimeoutMs: DEFAULTS.agentTimeoutMs,
  branchMode: DEFAULT_BRANCH_MODE,
  gitProvider: DEFAULT_GIT_PROVIDER,
  learningEnabled: DEFAULTS.learningEnabled,
  maxDecompositionsPerTask: DEFAULTS.maxDecompositionsPerTask,
  maxOutputHistoryBytes: DEFAULTS.maxOutputBufferBytes,
  maxRetries: DEFAULTS.maxRetries,
  maxRuntimeMs: 0,
  memory: {
    enableGarbageCollectionHints: DEFAULTS.enableGcHints,
    maxOutputBufferBytes: DEFAULTS.maxOutputBufferBytes,
    memoryThresholdMb: DEFAULTS.memoryThresholdMb,
    memoryWarningThresholdMb: DEFAULTS.memoryWarningThresholdMb,
  },
  notifications: {
    markerFilePath: undefined,
    systemNotification: false,
    webhookUrl: undefined,
  },
  retryDelayMs: DEFAULTS.retryDelayMs,
  retryWithContext: DEFAULTS.retryWithContext,
  stuckThresholdMs: DEFAULTS.stuckThresholdMs,
  technicalDebtReview: {
    enabled: true,
  },
  verification: DEFAULT_VERIFICATION,
  workflowMode: "standard",
};

export const DEFAULT_CONFIG: RalphConfig = {
  agent: DEFAULTS.agent,
  maxRetries: DEFAULTS.maxRetries,
  retryDelayMs: DEFAULTS.retryDelayMs,
};

export const VALID_AGENTS: AgentType[] = ["grok", "claude", "codex", "agy", "opencode", "t3"];

export const AGENT_TYPE_BY_LEGACY_AGENT_NAME: Record<LegacyAgentName, AgentType> = {
  cursor: "grok",
};

export const AGENT_DISPLAY_NAME_BY_AGENT_TYPE: Record<AgentType, string> = {
  agy: "Antigravity",
  claude: "Claude Code",
  codex: "Codex",
  grok: "Grok Build",
  opencode: "OpenCode",
  t3: "T3 Code",
};

export const AGENT_CHOICES = VALID_AGENTS.map((agentType) => ({
  label: AGENT_DISPLAY_NAME_BY_AGENT_TYPE[agentType],
  value: agentType,
}));

export const DEFAULT_MAX_OUTPUT_BUFFER_BYTES = DEFAULTS.maxOutputBufferBytes;
export const DEFAULT_MEMORY_WARNING_THRESHOLD_MB = DEFAULTS.memoryWarningThresholdMb;
export const DEFAULT_ENABLE_GC_HINTS = DEFAULTS.enableGcHints;

export const AGENT_COMMANDS: Record<AgentType, string[]> = {
  agy: ["agy", "--dangerously-skip-permissions", "--output-format", "stream-json"],
  claude: [
    "claude",
    "-p",
    "--dangerously-skip-permissions",
    "--output-format",
    "stream-json",
    "--verbose",
  ],
  codex: ["codex", "exec", "--full-auto", "--json"],
  grok: ["grok", "--always-approve", "--output-format", "stream-json"],
  opencode: ["opencode", "run", "--format", "json", "--auto"],
  t3: ["t3", "thread", "start", "--wait", "--json"],
};

export const PROMPT_FLAG_ARGUMENTS_BY_AGENT_TYPE: Record<AgentType, string[]> = {
  agy: ["--print"],
  claude: [],
  codex: [],
  grok: ["-p"],
  opencode: [],
  t3: ["."],
};

export const NON_STREAMING_AGENTS: AgentType[] = ["t3"];

export const T3_PROVIDER_QUALIFIED_MODEL_PATTERN = /^([^/\s]+)\/(\S+)$/;
