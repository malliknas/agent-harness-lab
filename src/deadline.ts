export class DeadlineError extends Error {
  constructor(message = "Operation deadline exceeded.") { super(message); this.name = "DeadlineError"; }
}

/** Bound an operation and pass cancellation to its implementation. */
export async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>, milliseconds: number,
                                 parent?: AbortSignal): Promise<T> {
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 1) throw new Error("Timeout must be a positive integer.");
  const controller = new AbortController();
  const propagate = () => controller.abort(parent?.reason ?? new DeadlineError());
  if (parent?.aborted) propagate();
  else parent?.addEventListener("abort", propagate, { once: true });
  const timer = setTimeout(() => controller.abort(new DeadlineError()), milliseconds);
  const started = performance.now();
  let onAbort: () => void = () => {};
  try {
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(controller.signal.reason instanceof Error ? controller.signal.reason : new DeadlineError());
      if (controller.signal.aborted) onAbort();
      else controller.signal.addEventListener("abort", onAbort, { once: true });
    });
    controller.signal.throwIfAborted();
    const result = await Promise.race([Promise.resolve().then(() => operation(controller.signal)), aborted]);
    if (performance.now() - started >= milliseconds) controller.abort(new DeadlineError());
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", propagate);
    controller.signal.removeEventListener("abort", onAbort);
  }
}
