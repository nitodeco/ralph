import { OUTPUT_BUFFER_END_RATIO } from "@/lib/constants/ui.ts";

const NOTICE = "\n... [output truncated due to size limit] ...\n";
const INITIAL_CAPACITY_IN_BYTES = 4_096;
const CONTINUATION_MASK = 0xc0;
const CONTINUATION_PREFIX = 0x80;

function isContinuationByte(value: number): boolean {
  return (value & CONTINUATION_MASK) === CONTINUATION_PREFIX;
}

function readPrefix(bytes: Buffer, limitInBytes: number): string {
  const boundary = { end: limitInBytes };

  while (boundary.end > 0 && isContinuationByte(bytes.at(boundary.end) ?? 0)) {
    boundary.end--;
  }

  return bytes.toString("utf8", 0, boundary.end);
}

function readSuffix(bytes: Buffer, limitInBytes: number): string {
  const boundary = { start: Math.max(0, bytes.length - limitInBytes) };

  while (isContinuationByte(bytes.at(boundary.start) ?? 0)) {
    boundary.start++;
  }

  return bytes.toString("utf8", boundary.start);
}

function getSizes(limitInBytes: number) {
  const availableInBytes = Math.max(0, limitInBytes - NOTICE.length);
  const tailInBytes = Math.floor(availableInBytes * OUTPUT_BUFFER_END_RATIO);

  return { headInBytes: availableInBytes - tailInBytes, tailInBytes };
}

export function truncateUtf8(output: string, limitInBytes: number): string {
  if (limitInBytes <= 0) {
    return "";
  }

  if (output.length <= limitInBytes && Buffer.byteLength(output) <= limitInBytes) {
    return output;
  }

  if (limitInBytes <= NOTICE.length) {
    return NOTICE.slice(0, limitInBytes);
  }

  const { headInBytes, tailInBytes } = getSizes(limitInBytes);

  return (
    readPrefix(Buffer.from(output.slice(0, headInBytes + 1)), headInBytes) +
    NOTICE +
    (tailInBytes ? readSuffix(Buffer.from(output.slice(-tailInBytes - 1)), tailInBytes) : "")
  );
}

export class OutputBuffer {
  private bytes = Buffer.alloc(0);
  private lengthInBytes = 0;
  private isTruncated = false;
  private tailOffset = 0;
  private head = "";
  private readonly limitInBytes: number;

  constructor(limitInBytes: number) {
    this.limitInBytes = Math.max(0, Math.floor(limitInBytes));
  }

  append(text: string): void {
    if (!text || !this.limitInBytes) {
      return;
    }

    const requiredInBytes = this.lengthInBytes + Buffer.byteLength(text);

    if (!this.isTruncated && requiredInBytes <= this.limitInBytes) {
      if (requiredInBytes > this.bytes.length) {
        const expanded = Buffer.allocUnsafe(
          Math.min(
            this.limitInBytes,
            Math.max(INITIAL_CAPACITY_IN_BYTES, requiredInBytes, this.bytes.length * 2),
          ),
        );
        this.bytes.copy(expanded, 0, 0, this.lengthInBytes);
        this.bytes = expanded;
      }

      this.lengthInBytes += this.bytes.write(text, this.lengthInBytes);
      return;
    }

    const { headInBytes, tailInBytes } = getSizes(this.limitInBytes);

    if (!this.isTruncated) {
      const existing = this.bytes.subarray(0, this.lengthInBytes);
      const prefix =
        existing.length > headInBytes
          ? existing
          : Buffer.concat([existing, Buffer.from(text.slice(0, headInBytes + 1))]);
      this.head = readPrefix(prefix, headInBytes);
      this.bytes = Buffer.alloc(tailInBytes);
      existing.copy(
        this.bytes,
        Math.max(0, tailInBytes - existing.length),
        Math.max(0, existing.length - tailInBytes),
      );
      this.isTruncated = true;
    }

    if (!tailInBytes) {
      return;
    }

    const incoming = Buffer.from(text.slice(-tailInBytes - 1));

    if (incoming.length >= tailInBytes) {
      incoming.copy(this.bytes, 0, incoming.length - tailInBytes);
      this.tailOffset = 0;
      return;
    }

    const written = incoming.copy(this.bytes, this.tailOffset);
    incoming.copy(this.bytes, 0, written);
    this.tailOffset = (this.tailOffset + incoming.length) % tailInBytes;
  }

  toString(): string {
    if (!this.isTruncated) {
      return this.bytes.toString("utf8", 0, this.lengthInBytes);
    }

    const { tailInBytes } = getSizes(this.limitInBytes);
    const tail = this.bytes;
    const orderedTail = Buffer.concat([
      tail.subarray(this.tailOffset),
      tail.subarray(0, this.tailOffset),
    ]);

    return this.head + NOTICE.slice(0, this.limitInBytes) + readSuffix(orderedTail, tailInBytes);
  }
}
