import { expect, test } from "bun:test";
import { resolveTaskIndex } from "./task-identifier.ts";

const prd = {
  project: "fixture",
  tasks: ["Keep", "1. Add tests"].map((title) => ({
    title,
    description: "",
    steps: [],
    done: false,
    id: "1-" + title,
  })),
};

test("only complete decimal identifiers select by position", () => {
  expect(resolveTaskIndex(prd, " 01 ")).toBe(0);
  expect(resolveTaskIndex(prd, "1. ADD TESTS")).toBe(1);
  for (const identifier of ["1oops", "1.5", "+1", "1e0", "0", "3", ""]) {
    expect(resolveTaskIndex(prd, identifier)).toBeNull();
  }
});

test("dependency commands can resolve digit-prefixed IDs without expanding task mutation syntax", () => {
  expect(resolveTaskIndex(prd, "1-1. Add tests", true)).toBe(1);
  expect(resolveTaskIndex(prd, "1-1. Add tests")).toBeNull();
});
