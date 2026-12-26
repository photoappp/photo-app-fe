// Only progress on this query extends its deadline. The timer must also run
// while a native read is outstanding, so a hung promise cannot pin the UI.
export function watchMediaIndex<T>({
  current,
  read,
  apply,
  fail,
}: {
  current: () => boolean;
  read: () => Promise<{ progress: string; result?: T } | undefined>;
  apply: (result: T) => void;
  fail: (error: unknown) => void;
}) {
  let busy = false;
  let stopped = false;
  let progress: string | undefined;
  let lastChange = Date.now();
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  const check = async () => {
    if (stopped || !current()) return stop();
    if (Date.now() - lastChange >= 60000) {
      stop();
      fail(new Error("Photo index stalled"));
      return;
    }
    if (busy) return;
    busy = true;
    try {
      const page = await read();
      if (stopped || !current() || !page) return;
      if (progress !== page.progress) {
        progress = page.progress;
        lastChange = Date.now();
      }
      if (page.result !== undefined) {
        apply(page.result);
        stop();
      }
    } catch (error) {
      if (stopped || !current()) return;
      stop();
      fail(error);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void check(), 1000);
  void check();
  return stop;
}
