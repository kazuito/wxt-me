import { useCallback, useEffect, useState } from "react";
import { fetchStatus, rescan, type UiStatus } from "../lib/companion.ts";
import { errorMessage } from "../lib/format.ts";
import { type Installed, lookupInstalled } from "../lib/targets.ts";

const REFRESH_INTERVAL = 2000;

export type RunAction = (action: () => Promise<unknown>) => Promise<void>;

export function useCompanion() {
  const [status, setStatus] = useState<UiStatus>();
  const [installed, setInstalled] = useState<Installed>({});
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchStatus();
      const lookup = await lookupInstalled(next.targets);
      setStatus(next);
      setInstalled(lookup);
      setFailure(undefined);
    } catch (error) {
      setFailure(errorMessage(error));
    }
    setNow(Date.now());
  }, []);

  const run = useCallback<RunAction>(
    async (action) => {
      setBusy(true);
      try {
        await action();
      } catch (error) {
        setFailure(errorMessage(error));
      } finally {
        await refresh();
        setBusy(false);
      }
    },
    [refresh],
  );

  useEffect(() => {
    void refresh().then(() => rescan().then(refresh, () => {}));
    const timer = setInterval(refresh, REFRESH_INTERVAL);
    return () => clearInterval(timer);
  }, [refresh]);

  return { status, installed, failure, busy, now, run };
}
