import { expect, test } from "bun:test";
import { OutputBuffer, truncateUtf8 } from "./output-buffer.ts";

test("streaming retention matches one-shot truncation at every UTF-8 boundary", () => {
  const chunks = [
    "漢",
    "ç",
    "a",
    "€",
    "𐐷",
    "long message".repeat(12),
    "字",
    "zz",
    "€",
    "b",
    "漢",
    "𐐷",
    "abc",
  ];
  for (const limitInBytes of Array.from({ length: 220 }, (_, index) => index)) {
    const buffer = new OutputBuffer(limitInBytes);
    const seen: string[] = [];
    for (const text of chunks) {
      seen.push(text);
      buffer.append(text);
      const retained = buffer.toString();
      expect(retained).toBe(truncateUtf8(seen.join(""), limitInBytes));
      expect(Buffer.byteLength(retained)).toBeLessThanOrEqual(limitInBytes);
      expect(retained).not.toContain("�");
    }
  }
});

test("repeated wraparound keeps the beginning and the latest output", () => {
  const buffer = new OutputBuffer(100);
  buffer.append("first");
  for (const index of Array.from({ length: 1_000 }, (_, position) => position)) {
    buffer.append(String(index));
  }
  expect(buffer.toString().startsWith("first")).toBe(true);
  expect(buffer.toString().endsWith("997998999")).toBe(true);
  expect(Buffer.byteLength(buffer.toString())).toBe(100);
});

test("the first overflow can arrive before the tail has filled", () => {
  const buffer = new OutputBuffer(250);
  buffer.append("a".repeat(120));
  buffer.append("b".repeat(135));
  expect(buffer.toString()).toBe(truncateUtf8("a".repeat(120) + "b".repeat(135), 250));
});
