import { appendProgress } from "@/lib/progress.ts";
import { formatVerificationResult, runVerification } from "@/lib/verification.ts";
import type { VerificationConfig, VerificationResult } from "@/types.ts";
import type { Handler, VerificationStateCallback } from "./types.ts";

export interface VerificationHandlerOptions {
  onStateChange: VerificationStateCallback;
}

export class VerificationHandler implements Handler {
  private lastResult: VerificationResult | null = null;
  private maybeController?: AbortController;
  private onStateChange: VerificationStateCallback;

  constructor(options: VerificationHandlerOptions) {
    this.onStateChange = options.onStateChange;
  }

  reset(): void {
    this.lastResult = null;
    if (this.maybeController) {
      this.maybeController.abort();
      delete this.maybeController;
      this.onStateChange(false, null);
    }
  }

  getLastResult(): VerificationResult | null {
    return this.lastResult;
  }

  getIsRunning(): boolean {
    return this.maybeController !== undefined;
  }

  async run(config: VerificationConfig): Promise<VerificationResult> {
    this.reset();
    const controller = new AbortController();
    this.maybeController = controller;
    this.onStateChange(true, null);

    const verificationResult = await runVerification(config, controller.signal);
    controller.signal.throwIfAborted();

    this.lastResult = verificationResult;
    delete this.maybeController;
    this.onStateChange(false, verificationResult);
    appendProgress(formatVerificationResult(verificationResult));

    return verificationResult;
  }
}
