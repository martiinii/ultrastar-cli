// A slot stays occupied through cancellation until the job finishes cleaning up.
export function downloadQueue(limit: number) {
  const waiting = new Map<number, () => void>();
  const running = new Set<number>();

  function drain() {
    for (const start of waiting.values()) {
      if (running.size >= limit) break;
      start();
    }
  }

  return {
    resize(concurrency: number) {
      limit = concurrency;
      drain();
    },
    async run(id: number, signal: AbortSignal, task: () => Promise<string>) {
      signal.throwIfAborted();
      if (running.has(id) || waiting.has(id)) throw new Error(`USDB #${id} is already queued.`);
      await new Promise<void>((resolve, reject) => {
        function cancel() {
          waiting.delete(id);
          reject(signal.reason);
        }
        signal.addEventListener("abort", cancel, { once: true });
        waiting.set(id, () => {
          signal.removeEventListener("abort", cancel);
          waiting.delete(id);
          running.add(id);
          resolve();
        });
        drain();
      });
      try {
        signal.throwIfAborted();
        return await task();
      } finally {
        running.delete(id);
        drain();
      }
    },
  };
}
