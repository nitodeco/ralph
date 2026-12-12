import { ErrorCode, createError, formatError } from "@/lib/errors.ts";
import { getPrdService } from "@/lib/services/index.ts";
import { resolveTaskIndex } from "./task-identifier.ts";

type LookupMode = "task" | "dependency";

function failLookup(
  code: ErrorCode,
  message: string,
  jsonOutput: boolean,
  maybeUsage?: { suggestion: string; command: string },
): never {
  const error = createError(code, message);

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        { code, error: message, suggestion: maybeUsage?.suggestion ?? error.suggestion },
        null,
        2,
      ),
    );
  } else if (maybeUsage) {
    console.error(`\x1b[31mError:\x1b[0m ${message}`);
    console.log(`\nUsage: ralph ${maybeUsage.command}`);
  } else {
    console.error(formatError(error));
  }

  process.exit(1);
}

export function requirePrd(jsonOutput: boolean) {
  const prdService = getPrdService();
  const prd = prdService.get();

  if (!prd) {
    failLookup(ErrorCode.PRD_NOT_FOUND, "No PRD found", jsonOutput);
  }

  return { prdService, prd };
}

function requireIdentifier(identifier: string, jsonOutput: boolean, mode: LookupMode): void {
  if (!identifier.trim()) {
    failLookup(
      ErrorCode.PRD_TASK_NOT_FOUND,
      "Task identifier is required",
      jsonOutput,
      mode === "dependency"
        ? {
            suggestion: "Provide a task number (1-based), task title, or task id",
            command: "dependency show <task-number|task-title|task-id>",
          }
        : {
            suggestion: "Provide a task number (1-based) or task title",
            command: "task done <task-number|task-title>",
          },
    );
  }
}

export function requireTask(identifier: string, jsonOutput: boolean, mode: LookupMode = "task") {
  requireIdentifier(identifier, jsonOutput, mode);
  const { prd, prdService } = requirePrd(jsonOutput);
  const taskIndex = resolveTaskIndex(prd, identifier, mode === "dependency");
  const task = taskIndex === null ? undefined : prd.tasks.at(taskIndex);

  if (taskIndex === null || !task) {
    failLookup(ErrorCode.PRD_TASK_NOT_FOUND, `Task not found: "${identifier}"`, jsonOutput);
  }

  return { prd, prdService, task, taskIndex };
}

export function requireDependencyTarget(
  identifier: string,
  dependencyId: string,
  jsonOutput: boolean,
  action: "add" | "remove",
) {
  if (!dependencyId.trim()) {
    requireIdentifier(identifier, jsonOutput, "dependency");
    failLookup(ErrorCode.INVALID_INPUT, "Dependency ID is required", jsonOutput, {
      suggestion:
        action === "add"
          ? "Provide a task ID to add as a dependency"
          : "Provide a dependency ID to remove",
      command: `dependency ${action} <task> <dependency-id>`,
    });
  }

  return requireTask(identifier, jsonOutput, "dependency");
}
