import { isStreamJsonMessage } from "@/lib/type-guards.ts";

export interface StreamJsonMessage {
  type: string;
  subtype?: string;
  item?: { type: string; text?: string };
  text?: string;
  message?: {
    role: string;
    content: { type: string; text?: string }[];
  };
  result?: string;
}

export function parseStreamJsonLine(line: string): string | null {
  if (!line.trim()) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(line);

    if (!isStreamJsonMessage(parsed)) {
      return line;
    }

    if (parsed.type === "item.completed" && parsed.item?.type === "agent_message") {
      return typeof parsed.item.text === "string" ? parsed.item.text : null;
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
