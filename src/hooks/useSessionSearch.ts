import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionMeta } from "@/types";
import {
  buildSessionSearch,
  sessionDocuments,
  type SearchRequest,
  type SearchResponse,
} from "@/lib/sessionSearch";

interface UseSessionSearchOptions {
  sessions: SessionMeta[];
  providerFilter: string;
  query: string;
}

interface HistoryIndex {
  sessions: SessionMeta[];
  worker?: Worker;
  local?: ReturnType<typeof buildSessionSearch>;
}

export function useSessionSearch({
  sessions,
  providerFilter,
  query,
}: UseSessionSearchOptions) {
  const needle = query.trim();
  const history = useRef<HistoryIndex>();
  const [result, setResult] = useState<
    SearchResponse & { sessions: SessionMeta[] }
  >();

  useEffect(
    () => () => {
      history.current?.worker?.terminate();
      history.current = undefined;
    },
    [],
  );

  useEffect(() => {
    // Clearing the input switches the list back to recent sessions. Keep the
    // index for the last immutable history snapshot until it changes or we leave.
    if (!needle) return;
    if (history.current?.sessions !== sessions) {
      history.current?.worker?.terminate();
      history.current = { sessions };
    }
    if (!sessions.length) return;
    const current = history.current;
    let active = true;
    const searchLocally = () => {
      current.worker?.terminate();
      current.worker = undefined;
      if (!active) return;
      current.local ??= buildSessionSearch(sessionDocuments(sessions));
      setResult({ sessions, query: needle, matches: current.local(needle) });
    };
    if (typeof Worker === "undefined" || current.local) {
      searchLocally();
      return;
    }

    try {
      const request: SearchRequest = { query: needle };
      if (!current.worker) {
        current.worker = new Worker(
          new URL("../lib/sessionSearch.worker.ts", import.meta.url),
          { type: "module" },
        );
        request.documents = sessionDocuments(sessions);
      }
      const worker = current.worker;
      worker.onmessage = ({ data }: MessageEvent<SearchResponse>) => {
        if (active && data.query === needle) setResult({ sessions, ...data });
      };
      worker.onerror = (event) => {
        event.preventDefault();
        searchLocally();
      };
      worker.onmessageerror = searchLocally;
      worker.postMessage(request);
      return () => {
        active = false;
        worker.onmessage = null;
      };
    } catch {
      // Some desktop WebViews disallow workers on custom URL schemes.
      searchLocally();
    }
  }, [needle, sessions]);

  const matches =
    result?.sessions === sessions && result.query === needle
      ? result.matches
      : undefined;
  const filteredSessions = useMemo(() => {
    const byProvider = (s: SessionMeta) =>
      providerFilter === "all" || s.providerId === providerFilter;
    if (!needle) {
      return sessions
        .filter(byProvider)
        .sort(
          (a, b) =>
            (b.lastActiveAt ?? b.createdAt ?? 0) -
            (a.lastActiveAt ?? a.createdAt ?? 0),
        );
    }
    return matches?.map((i) => sessions[i]).filter(byProvider) ?? [];
  }, [sessions, providerFilter, needle, matches]);
  return {
    filteredSessions,
    isSearching: !!needle && sessions.length > 0 && !matches,
  };
}
