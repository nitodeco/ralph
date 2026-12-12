import { getErrorMessage } from "./errors.ts";
import { FORCE_KILL_TIMEOUT_MS } from "./constants/ui.ts";

type ExitReason =
  | "quit"
  | "complete"
  | "error"
  | "memory_threshold"
  | "SIGINT"
  | "SIGTERM"
  | "SIGHUP"
  | { binaryPath: string };

export interface ManagedChild {
  kill(signal: "SIGTERM" | "SIGKILL"): unknown;
  exited: Promise<unknown>;
}

interface LifecycleOptions {
  cleanup: (() => void)[];
  restart: (binaryPath: string) => number;
  exit: (code: number) => void;
}

const MEMORY_EXIT_CODE = 137;

function attempt(operation: () => void): void {
  try {
    operation();
  } catch (error) {
    console.error(getErrorMessage(error));
  }
}

export class ChildRegistry {
  private readonly children = new Set<ManagedChild>();
  private isClosing = false;

  track(child: ManagedChild): void {
    if (this.isClosing) {
      attempt(() => child.kill("SIGKILL"));

      return;
    }

    this.children.add(child);
    void child.exited.then(
      () => this.children.delete(child),
      () => this.children.delete(child),
    );
  }

  forceStop(): void {
    this.isClosing = true;

    for (const child of this.children) {
      attempt(() => child.kill("SIGKILL"));
    }

    this.children.clear();
  }

  async stop(timeoutInMs = FORCE_KILL_TIMEOUT_MS): Promise<void> {
    this.isClosing = true;

    if (!this.children.size) {
      return;
    }

    for (const child of this.children) {
      attempt(() => child.kill("SIGTERM"));
    }

    const deadline = Promise.withResolvers<void>();
    const timer = setTimeout(() => deadline.resolve(), timeoutInMs);
    await Promise.race([
      deadline.promise,
      Promise.allSettled(Array.from(this.children, (child) => child.exited)),
    ]);
    clearTimeout(timer);
    this.forceStop();
  }
}

export function terminateChild(child: ManagedChild, maybeTimeoutInMs?: number): void {
  const children = new ChildRegistry();
  children.track(child);
  void children.stop(maybeTimeoutInMs);
}

export const ownedChildren = new ChildRegistry();

export class ApplicationLifecycle {
  private readonly children: ChildRegistry;
  private readonly options: LifecycleOptions;
  private hasShutdownStarted = false;
  private hasCancelledRestart = false;
  private isInstalled = false;

  constructor(options: LifecycleOptions, children = new ChildRegistry()) {
    this.children = children;
    this.options = options;
  }

  install(events: NodeJS.EventEmitter = process): void {
    if (this.isInstalled) {
      return;
    }

    this.isInstalled = true;
    const signals: Extract<ExitReason, NodeJS.Signals>[] = ["SIGINT", "SIGTERM", "SIGHUP"];

    for (const signal of signals) {
      events.on(signal, () => {
        void this.shutdown(signal);
      });
    }

    events.once("exit", () => {
      this.cleanup();
      this.children.forceStop();
    });
  }

  private cleanup(): void {
    if (this.hasShutdownStarted) {
      return;
    }

    this.hasShutdownStarted = true;

    for (const step of this.options.cleanup) {
      attempt(step);
    }
  }

  async shutdown(reason: ExitReason): Promise<void> {
    if (this.hasShutdownStarted) {
      if (reason !== "complete") {
        this.hasCancelledRestart = true;
      }

      return;
    }

    this.cleanup();

    await this.children.stop();

    if (typeof reason === "object" && !this.hasCancelledRestart) {
      try {
        this.options.exit(this.options.restart(reason.binaryPath));
      } catch (error) {
        console.error(getErrorMessage(error));
        this.options.exit(1);
      }

      return;
    }

    this.options.exit(
      reason === "memory_threshold" ? MEMORY_EXIT_CODE : reason === "error" ? 1 : 0,
    );
  }
}
