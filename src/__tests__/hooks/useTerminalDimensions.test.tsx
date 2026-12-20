import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { render } from "ink";
import {
  useTerminalDimensions,
  type UseTerminalDimensionsResult,
} from "@/hooks/useTerminalDimensions.ts";

interface DimensionsHarnessProps {
  readonly onDimensions: (dimensions: UseTerminalDimensionsResult) => void;
}

function DimensionsHarness({ onDimensions }: DimensionsHarnessProps): null {
  const dimensions = useTerminalDimensions();

  onDimensions(dimensions);

  return null;
}

describe("useTerminalDimensions", () => {
  test("reads initial dimensions and updates breakpoints on resize", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errorOutput = new PassThrough();
    const snapshots: UseTerminalDimensionsResult[] = [];

    let columns = 50;
    let rows = 20;

    Object.defineProperties(output, {
      columns: { configurable: true, get: () => columns },
      isTTY: { value: true },
      rows: { configurable: true, get: () => rows },
    });

    const inkInstance = render(
      <DimensionsHarness onDimensions={(dimensions) => snapshots.push(dimensions)} />,
      {
        interactive: false,
        stderr: errorOutput,
        stdin: input,
        stdout: output,
      },
    );

    await Bun.sleep(20);

    expect(snapshots.at(-1)).toEqual({
      breakpoint: "narrow",
      height: 20,
      isMedium: false,
      isNarrow: true,
      isWide: false,
      width: 50,
    });

    columns = 120;
    rows = 40;
    output.emit("resize");

    await Bun.sleep(20);

    expect(snapshots.at(-1)).toEqual({
      breakpoint: "wide",
      height: 40,
      isMedium: false,
      isNarrow: false,
      isWide: true,
      width: 120,
    });

    inkInstance.unmount();
    await inkInstance.waitUntilExit();
  });
});
