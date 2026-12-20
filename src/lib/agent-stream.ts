import { isAgyStepUpdateEvent, isAgyStreamEvent, isStreamJsonMessage } from "@/lib/type-guards.ts";

export interface StreamJsonMessage {
  type: string;
  subtype?: string;
  item?: { type: string; text?: string };
  part?: { type: string; text?: string };
  text?: string;
  message?: {
    role: string;
    content: { type: string; text?: string }[];
  };
  result?: string;
}

export interface AgyStepUpdateEvent {
  event: "step_update";
  step_update: {
    step_type: string;
    text_delta?: string;
  };
}

function parseAgyStreamEvent(parsed: unknown): string | null {
  if (!isAgyStepUpdateEvent(parsed)) {
    return null;
  }

  const { step_update: stepUpdate } = parsed;

  if (stepUpdate.step_type !== "agent_response" || typeof stepUpdate.text_delta !== "string") {
    return null;
  }

  return stepUpdate.text_delta || null;
}

export function parseStreamJsonLine(line: string): string | null {
  if (!line.trim()) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(line);

    if (isAgyStreamEvent(parsed)) {
      return parseAgyStreamEvent(parsed);
    }

    if (!isStreamJsonMessage(parsed)) {
      return line;
    }

    if (parsed.type === "item.completed" && parsed.item?.type === "agent_message") {
      return typeof parsed.item.text === "string" ? parsed.item.text : null;
    }

    if (parsed.type === "text" && parsed.part?.type === "text") {
      return typeof parsed.part.text === "string" && parsed.part.text ? parsed.part.text : null;
    }

    if (parsed.type === "assistant" && Array.isArray(parsed.message?.content)) {
      return (
        parsed.message.content
          .filter((block) => block?.type === "text" && typeof block.text === "string")
          .map((block) => block.text)
          .join("") || null
      );
    }

    if (
      parsed.type === "result" &&
      parsed.subtype === "success" &&
      typeof parsed.result === "string"
    ) {
      return parsed.result;
    }

    return null;
  } catch {
    return line;
  }
}
