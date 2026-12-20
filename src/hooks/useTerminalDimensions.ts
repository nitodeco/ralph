import { useWindowSize } from "ink";

export interface TerminalDimensions {
  width: number;
  height: number;
}

export type TerminalBreakpoint = "narrow" | "medium" | "wide";

const NARROW_MAX_WIDTH = 60;
const MEDIUM_MAX_WIDTH = 100;

function getBreakpoint(width: number): TerminalBreakpoint {
  if (width <= NARROW_MAX_WIDTH) {
    return "narrow";
  }

  if (width <= MEDIUM_MAX_WIDTH) {
    return "medium";
  }

  return "wide";
}

export interface UseTerminalDimensionsResult {
  width: number;
  height: number;
  breakpoint: TerminalBreakpoint;
  isNarrow: boolean;
  isMedium: boolean;
  isWide: boolean;
}

export function useTerminalDimensions(): UseTerminalDimensionsResult {
  const { columns: width, rows: height } = useWindowSize();
  const breakpoint = getBreakpoint(width);

  return {
    breakpoint,
    height,
    isMedium: breakpoint === "medium",
    isNarrow: breakpoint === "narrow",
    isWide: breakpoint === "wide",
    width,
  };
}
