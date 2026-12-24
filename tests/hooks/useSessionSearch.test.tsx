import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSessionSearch } from "@/hooks/useSessionSearch";
import {
  buildSessionSearch,
  sessionDocuments,
  type SearchResponse,
} from "@/lib/sessionSearch";

const history = [
  {
    sessionId: "abcd-1234",
    providerId: "codex",
    title: "检查供应商切换",
    summary: "修复异常",
    projectDir: "/project/sample",
    sourcePath: "/archive/one.jsonl",
    lastActiveAt: 10,
  },
  {
    sessionId: "abcd-5678",
    providerId: "claude",
    title: "供应商配置",
    createdAt: 20,
  },
];

class TestWorker {
  static instances: TestWorker[] = [];
  constructor() {
    TestWorker.instances.push(this);
  }
  postMessage = vi.fn();
  terminate = vi.fn();
  onmessage?: (event: { data: SearchResponse }) => void;
  onerror?: (event: Event) => void;
}

const initialProps = { sessions: history, providerFilter: "all", query: "" };
afterEach(() => {
  vi.unstubAllGlobals();
  TestWorker.instances = [];
});

describe("session metadata search", () => {
  it("preserves substring, path, ID and multi-term matches beyond the default result limit", () => {
    const search = buildSessionSearch(sessionDocuments(history));
    expect(search("应商切")).toEqual([0]);
    expect(search("1234")).toEqual([0]);
    expect(search("ARCHIVE")).toEqual([0]);
    expect(search("异常 sample")).toEqual([0]);
    expect(search("不存在")).toEqual([]);
    expect(
      buildSessionSearch(Array(150).fill("searchable"))("search"),
    ).toHaveLength(150);
  });

  it("reuses the history index after clearing or filtering and ignores superseded results", () => {
    vi.stubGlobal("Worker", TestWorker);
    const { result, rerender, unmount } = renderHook(useSessionSearch, {
      initialProps,
    });
    expect(TestWorker.instances).toHaveLength(0);
    expect(result.current.filteredSessions).toEqual([history[1], history[0]]);
    rerender({ ...initialProps, query: "切换" });
    const worker = TestWorker.instances[0];
    expect(worker.postMessage).toHaveBeenCalledWith({
      documents: sessionDocuments(history),
      query: "切换",
    });
    rerender({ ...initialProps, query: "供应商" });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ query: "供应商" });
    act(() => worker.onmessage?.({ data: { query: "切换", matches: [0] } }));
    expect(result.current.isSearching).toBe(true);
    act(() =>
      worker.onmessage?.({ data: { query: "供应商", matches: [0, 1] } }),
    );
    expect(result.current.filteredSessions).toEqual(history);
    rerender({ ...initialProps, query: "供应商", providerFilter: "claude" });
    expect(result.current.filteredSessions).toEqual([history[1]]);
    rerender({ ...initialProps, sessions: history.slice(0, 1) });
    rerender({ ...initialProps, query: "5678" });
    expect(TestWorker.instances).toHaveLength(1);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ query: "5678" });

    const deleted = history.slice(0, 1);
    const pending = worker.onmessage;
    rerender({ ...initialProps, sessions: deleted, query: "5678" });
    expect(worker.terminate).toHaveBeenCalledOnce();
    const replacement = TestWorker.instances[1];
    expect(replacement.postMessage).toHaveBeenCalledWith({
      query: "5678",
      documents: sessionDocuments(deleted),
    });
    act(() => pending?.({ data: { query: "5678", matches: [1] } }));
    expect(result.current.isSearching).toBe(true);
    act(() =>
      replacement.onmessage?.({ data: { query: "5678", matches: [] } }),
    );
    expect(result.current.isSearching).toBe(false);
    expect(result.current.filteredSessions).toEqual([]);
    unmount();
    expect(replacement.terminate).toHaveBeenCalledOnce();
  });

  it("falls back to local search when a WebView rejects the worker", () => {
    vi.stubGlobal("Worker", TestWorker);
    const { result, rerender } = renderHook(useSessionSearch, {
      initialProps: { ...initialProps, query: "sample" },
    });
    const worker = TestWorker.instances[0];
    act(() => worker.onerror?.(new Event("error")));
    expect(result.current.filteredSessions).toEqual([history[0]]);
    rerender({ ...initialProps, query: "5678" });
    expect(result.current.filteredSessions).toEqual([history[1]]);
    expect(TestWorker.instances).toHaveLength(1);
  });
});
