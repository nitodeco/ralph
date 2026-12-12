import type { Subprocess } from "bun";
import { ownedChildren, terminateChild } from "@/lib/application-lifecycle.ts";

type AgentChild = Pick<Subprocess, "exitCode" | "kill" | "exited">;

class AgentProcessManagerClass {
  private controller = new AbortController();
  private maybeChild?: AgentChild;

  reset(): AbortSignal {
    this.kill();
    this.controller = new AbortController();

    return this.controller.signal;
  }

  attach(child: AgentChild): void {
    if (this.maybeChild && this.maybeChild !== child) {
      this.release(this.maybeChild);
    }

    ownedChildren.track(child);
    this.maybeChild = child;
  }

  release(child: AgentChild): void {
    if (this.maybeChild !== child) {
      return;
    }

    delete this.maybeChild;

    if (child.exitCode === null) {
      terminateChild(child);
    }
  }

  isRunning(): boolean {
    return this.maybeChild?.exitCode === null;
  }

  kill(signal = this.controller.signal): void {
    if (signal !== this.controller.signal) {
      return;
    }

    this.controller.abort();

    if (this.maybeChild) {
      this.release(this.maybeChild);
    }
  }
}

export const AgentProcessManager = new AgentProcessManagerClass();
