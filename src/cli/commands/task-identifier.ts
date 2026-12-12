import type { Prd } from "@/types.ts";

export function resolveTaskIndex(prd: Prd, identifier: string, allowId = false): number | null {
  const trimmed = identifier.trim();

  if (trimmed === "") {
    return null;
  }

  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;

  if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= prd.tasks.length) {
    return parsed - 1;
  }

  const normalizedIdentifier = trimmed.toLowerCase();
  const matchingByTitle = prd.tasks.findIndex(
    (task) => task.title.toLowerCase() === normalizedIdentifier,
  );

  if (matchingByTitle !== -1) {
    return matchingByTitle;
  }

  if (!allowId) {
    return null;
  }

  const matchingById = prd.tasks.findIndex((task) => task.id === trimmed);

  if (matchingById !== -1) {
    return matchingById;
  }

  return null;
}
