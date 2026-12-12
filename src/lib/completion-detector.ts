export interface CompletionDetector {
  feed: (chunk: string) => void;
  isComplete: () => boolean;
  reset: () => void;
}

export function createCompletionDetector(marker: string): CompletionDetector {
  const overlapLength = Math.max(0, marker.length - 1);
  const state = { isFound: false, tail: "" };

  return {
    feed(chunk) {
      if (state.isFound || !chunk || !marker) {
        return;
      }

      state.isFound =
        chunk.includes(marker) || (state.tail + chunk.slice(0, overlapLength)).includes(marker);

      if (!state.isFound && overlapLength > 0) {
        state.tail =
          chunk.length >= overlapLength
            ? chunk.slice(-overlapLength)
            : (state.tail + chunk).slice(-overlapLength);
      }
    },
    isComplete: () => state.isFound,
    reset() {
      state.isFound = false;
      state.tail = "";
    },
  };
}
