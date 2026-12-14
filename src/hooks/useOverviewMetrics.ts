import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BiomeStatusSummary,
  OverviewHeroSummary,
  OverviewKpiId,
  OverviewKpiMetric,
  OverviewMetricsPayload,
  OverviewTone,
} from "@/data/overviewMetrics";
import {
  fetchMetrics,
  getBackendWakeStatus,
  subscribeBackendWakeStatus,
  wakeBackend,
  type ApiDataSource,
  type ApiResult,
  type BackendWakeStatus,
} from "@/services/bhoomiApi";

export type {
  BackendWakeStatus,
  BiomeStatusSummary,
  OverviewHeroSummary,
  OverviewKpiId,
  OverviewKpiMetric,
  OverviewMetricsPayload,
  OverviewTone,
};

export interface UseOverviewMetricsResult {
  readonly data: OverviewMetricsPayload | null;
  readonly isLoading: boolean;
  readonly source: ApiDataSource;
  readonly backendStatus: BackendWakeStatus;
  readonly replay: () => void;
}

function waitForRevealWindow(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();

  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const onAbort = () => {
      window.clearTimeout(timerId);
      resolve();
    };

    const timerId = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function resolveMetricsWithReveal(
  delayMs: number,
  signal: AbortSignal,
): Promise<ApiResult<OverviewMetricsPayload>> {
  const [result] = await Promise.all([
    fetchMetrics({ signal }),
    waitForRevealWindow(delayMs, signal),
  ]);
  return result;
}

export function useOverviewMetrics(
  delayMs = 900,
  enabled = true,
): UseOverviewMetricsResult {
  const [data, setData] = useState<OverviewMetricsPayload | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(enabled);
  const [source, setSource] = useState<ApiDataSource>("fallback");
  const [backendStatus, setBackendStatus] = useState<BackendWakeStatus>(() =>
    getBackendWakeStatus(),
  );
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled) return;
    setBackendStatus(getBackendWakeStatus());
    const unsubscribe = subscribeBackendWakeStatus((nextStatus) => {
      setBackendStatus(nextStatus);
    });
    void wakeBackend();
    return unsubscribe;
  }, [enabled]);

  const replay = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    void (async () => {
      try {
        const result = await resolveMetricsWithReveal(
          delayMs,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        setData(result.data);
        setSource(result.source);
        setIsLoading(false);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    })();
  }, [delayMs]);

  useEffect(() => {
    if (!enabled) return;
    if (backendStatus === "online" && source === "fallback" && !isLoading) {
      replay();
    }
  }, [backendStatus, enabled, isLoading, replay, source]);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    abortRef.current = controller;

    void (async () => {
      try {
        const result = await resolveMetricsWithReveal(
          delayMs,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        setData(result.data);
        setSource(result.source);
        setIsLoading(false);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [delayMs, enabled]);

  return {
    data,
    isLoading,
    source,
    backendStatus,
    replay,
  };
}
