/**
 * One read at a time. An event during a read schedules one more snapshot.
 * Reset detaches the old request so it cannot publish into the next outlet.
 */
export class ScopedRefresh {
  private active?: { again: boolean; done: Promise<void> };

  reset(): void { this.active = undefined; }

  run(read: (current: () => boolean) => Promise<void>): Promise<void> {
    if (this.active) {
      this.active.again = true;
      return this.active.done;
    }
    const job = { again: false, done: Promise.resolve() };
    this.active = job;
    const current = () => this.active === job;
    job.done = (async () => {
      try {
        do {
          job.again = false;
          await read(current);
        } while (current() && job.again);
      } finally {
        if (current()) this.active = undefined;
      }
    })();
    return job.done;
  }
}
