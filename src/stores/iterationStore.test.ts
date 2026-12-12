import { afterEach, expect, test } from "bun:test";
import { useIterationStore } from "./iterationStore.ts";

const store = useIterationStore.getState();
const starts: number[] = [];
const WAIT_IN_MS = 20;

function begin() {
  store.setCallbacks({ onIterationStart: (iteration) => starts.push(iteration) });
  store.setDelayMs(1);
  store.start();
}

afterEach(() => {
  store.reset();
  starts.length = 0;
});

test("pause preserves a delayed next iteration and resume schedules it once", async () => {
  begin();
  store.markIterationComplete(false);
  store.pause();
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1]);
  store.resume();
  store.resume();
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1, 2]);
});

test("late verification cannot restart a stopped run", async () => {
  begin();
  store.stop();
  store.markIterationComplete(false);
  store.restartCurrentIteration();
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1]);
  expect(useIterationStore.getState().isDelaying).toBe(false);
});

test("resume repeats interrupted work and advances verification completed while paused", async () => {
  begin();
  store.pause(true);
  store.resume();
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1, 1]);
  store.pause();
  store.markIterationComplete(false);
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1, 1]);
  store.resume();
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1, 1, 2]);
});

test("a fresh run cancels a previous scheduled restart", async () => {
  begin();
  store.restartCurrentIteration();
  store.startFromIteration(4);
  await Bun.sleep(WAIT_IN_MS);
  expect(starts).toEqual([1, 4]);
});
