import { useCallback, useEffect, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export interface UseUpdaterResult {
  pendingUpdate: Update | null;
  updateDismissed: boolean;
  updatingStatus: string | null;
  dismissUpdate: () => void;
  installUpdate: () => Promise<void>;
}

export function useUpdater(onError?: (message: string) => void): UseUpdaterResult {
  const [pendingUpdate, setPendingUpdate] = useState<Update | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const update = await check();
        if (!cancelled && update) {
          setPendingUpdate(update);
        }
      } catch {
        // Silently ignore in dev / offline mode
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const installUpdate = useCallback(async () => {
    if (!pendingUpdate || updatingStatus) return;
    try {
      setUpdatingStatus("Downloading...");
      let totalBytes = 0;
      let downloadedBytes = 0;
      await pendingUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalBytes = event.data.contentLength ?? 0;
          downloadedBytes = 0;
          setUpdatingStatus("Downloading 0%");
        } else if (event.event === "Progress") {
          downloadedBytes += event.data.chunkLength;
          if (totalBytes > 0) {
            const pct = Math.min(
              100,
              Math.round((downloadedBytes / totalBytes) * 100),
            );
            setUpdatingStatus(`Downloading ${pct}%`);
          }
        } else if (event.event === "Finished") {
          setUpdatingStatus("Restarting...");
        }
      });
      await relaunch();
    } catch (err) {
      setUpdatingStatus(null);
      onError?.(`Update failed: ${String(err)}`);
    }
  }, [pendingUpdate, updatingStatus, onError]);

  return {
    pendingUpdate,
    updateDismissed,
    updatingStatus,
    dismissUpdate,
    installUpdate,
  };
}
