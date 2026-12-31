// FP-176/FP-342: every calendar and Reminders action runs one at a time, so a
// fast double tap, or a tap during a switch-on backfill, cannot create two
// entries for one event or task. Shared by events and tasks.
let queue: Promise<unknown> = Promise.resolve();

export function runSerial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}
