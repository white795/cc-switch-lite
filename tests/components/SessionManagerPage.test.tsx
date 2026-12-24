import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionManagerPage } from "@/components/sessions/SessionManagerPage";
import { piApi } from "@/lib/api/pi";
import { sessionsApi } from "@/lib/api/sessions";
import type { SessionMessage, SessionMeta, VisibleApps } from "@/types";
import { DEFAULT_VISIBLE_APPS } from "@/config/appConfig";
import { setSessionFixtures } from "../msw/state";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();
const GROUP_EXPANSION_STORAGE_KEY =
  "cc-switch.sessionManager.groupExpansionState";

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}));

vi.mock("@/components/ConfirmDialog", () => ({
  ConfirmDialog: ({
    isOpen,
    title,
    message,
    confirmText,
    cancelText,
    onConfirm,
    onCancel,
  }: {
    isOpen: boolean;
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
    onConfirm: () => void;
    onCancel: () => void;
  }) =>
    isOpen ? (
      <div data-testid="confirm-dialog">
        <div>{title}</div>
        <div>{message}</div>
        <button onClick={onConfirm}>{confirmText}</button>
        <button onClick={onCancel}>{cancelText}</button>
      </div>
    ) : null,
}));

const renderPage = (appId = "codex", visibleApps?: VisibleApps) => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <SessionManagerPage appId={appId} visibleApps={visibleApps} />
      </QueryClientProvider>,
    ),
  };
};

const renderLongConversation = (providerId = "codex") => {
  const sourcePath = "/mock/long.jsonl";
  setSessionFixtures(
    [
      {
        providerId,
        sessionId: "long",
        title: "Long chat",
        sourcePath,
        lastActiveAt: 2,
      },
      {
        providerId,
        sessionId: "short",
        title: "Short chat",
        sourcePath: "/mock/short.jsonl",
        lastActiveAt: 1,
      },
    ],
    {
      [`${providerId}:${sourcePath}`]: Array.from({ length: 45 }, (_, i) => ({
        role: i % 7 === 0 ? "user" : "assistant",
        content: `Message ${i}`,
      })),
      [`${providerId}:/mock/short.jsonl`]: [{ role: "user", content: "Short" }],
    },
  );
  return renderPage(providerId);
};

const currentToc = () => screen.queryAllByLabelText(/^#\d+ Message /);

const openSearch = () => {
  const searchButton = Array.from(screen.getAllByRole("button")).find(
    (button) => button.querySelector(".lucide-search"),
  );

  if (!searchButton) {
    throw new Error("Search button not found");
  }

  fireEvent.click(searchButton);
};

const closeSearch = () => {
  const closeButton = Array.from(screen.getAllByRole("button")).find((button) =>
    button.querySelector(".lucide-x"),
  );

  if (!closeButton) {
    throw new Error("Search close button not found");
  }

  fireEvent.click(closeButton);
};

const openViewModeMenu = async () => {
  await userEvent.click(screen.getByRole("combobox", { name: /查看方式/i }));
};

const switchToGroupedView = async () => {
  await openViewModeMenu();
  const groupedOption = await screen.findByRole("option", { name: /分类/i });
  await userEvent.click(groupedOption);
  await waitFor(() =>
    expect(
      screen.queryByRole("option", { name: /分类/i }),
    ).not.toBeInTheDocument(),
  );
};

const switchProviderFilter = async (providerLabel: RegExp) => {
  const providerFilterTrigger = screen.getByRole("combobox", {
    name: /供应商筛选/i,
  });

  await userEvent.click(providerFilterTrigger);
  await userEvent.click(
    await screen.findByRole("option", { name: providerLabel }),
  );
};

const enterGroupedBatchMode = async () => {
  await switchToGroupedView();
  fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
};

const collapseAllGroups = () => {
  fireEvent.click(screen.getByRole("button", { name: /全部收起/i }));
};

const expandDirectoryGroup = (provider: string, directory: string) => {
  fireEvent.click(
    screen.getByRole("button", {
      name: new RegExp(`展开或折叠 ${provider} 供应商分组`),
    }),
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: new RegExp(`展开或折叠 ${directory} 目录分组`),
    }),
  );
};

describe("SessionManagerPage", () => {
  beforeEach(() => {
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
    window.localStorage.removeItem("cc-switch.sessionManager.listViewMode");
    window.localStorage.removeItem(GROUP_EXPANSION_STORAGE_KEY);

    const sessions: SessionMeta[] = [
      {
        providerId: "codex",
        sessionId: "codex-session-1",
        title: "Alpha Session",
        summary: "Alpha summary",
        projectDir: "/mock/codex",
        createdAt: 2,
        lastActiveAt: 20,
        sourcePath: "/mock/codex/session-1.jsonl",
        resumeCommand: "codex resume codex-session-1",
      },
      {
        providerId: "codex",
        sessionId: "codex-session-2",
        title: "Beta Session",
        summary: "Beta summary",
        projectDir: "/mock/codex",
        createdAt: 1,
        lastActiveAt: 10,
        sourcePath: "/mock/codex/session-2.jsonl",
        resumeCommand: "codex resume codex-session-2",
      },
      {
        providerId: "claude",
        sessionId: "claude-session-1",
        title: "Claude Session",
        summary: "Claude summary",
        projectDir: "/mock/claude",
        createdAt: 3,
        lastActiveAt: 30,
        sourcePath: "/mock/claude/session-1.jsonl",
        resumeCommand: "claude --resume claude-session-1",
      },
      {
        providerId: "codex",
        sessionId: "codex-session-3",
        title: "Gamma Session",
        summary: "Gamma summary",
        projectDir: null,
        createdAt: 0,
        lastActiveAt: 5,
        sourcePath: "/mock/codex/session-3.jsonl",
        resumeCommand: "codex resume codex-session-3",
      },
    ];
    const messages: Record<string, SessionMessage[]> = {
      "codex:/mock/codex/session-1.jsonl": [
        { role: "user", content: "alpha", ts: 20 },
      ],
      "codex:/mock/codex/session-2.jsonl": [
        { role: "user", content: "beta", ts: 10 },
      ],
      "codex:/mock/codex/session-3.jsonl": [
        { role: "user", content: "gamma", ts: 5 },
      ],
      "claude:/mock/claude/session-1.jsonl": [
        { role: "user", content: "claude", ts: 30 },
      ],
    };

    setSessionFixtures(sessions, messages);
  });

  it("loads the list and body while Codex titles are pending, then updates names without reloading messages", async () => {
    let resolveTitles!: (titles: Record<string, string>) => void;
    const titlesSpy = vi.spyOn(sessionsApi, "getCodexTitles").mockReturnValue(
      new Promise((resolve) => {
        resolveTitles = resolve;
      }),
    );
    const messagesSpy = vi.spyOn(sessionsApi, "getMessagePage");
    const { client } = renderPage();
    const messagesKey = [
      "sessionMessages",
      "codex",
      "/mock/codex/session-1.jsonl",
      20,
      "pages",
    ];

    expect(
      await screen.findByRole("heading", { name: "Alpha Session" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(client.getQueryData(messagesKey)).toMatchObject({
        pages: [{ messages: [{ role: "user", content: "alpha", ts: 20 }] }],
      }),
    );
    expect(titlesSpy).toHaveBeenCalledTimes(1);
    expect(messagesSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveTitles({ "codex-session-1": "Native Codex title" });
    });
    expect(
      await screen.findByRole("heading", { name: "Native Codex title" }),
    ).toBeInTheDocument();
    expect(client.getQueryState(messagesKey)?.status).toBe("success");
    expect(messagesSpy).toHaveBeenCalledTimes(1);
    titlesSpy.mockRestore();
    messagesSpy.mockRestore();
  });

  it("loads 50 recent sessions, appends on scroll, and reuses the loaded page and messages", async () => {
    const sessions = Array.from(
      { length: 120 },
      (_, index): SessionMeta => ({
        providerId: "codex",
        sessionId: `lazy-${index}`,
        title: `Lazy session ${index}`,
        lastActiveAt: 120 - index,
        sourcePath: `/mock/lazy/${index}.jsonl`,
      }),
    );
    setSessionFixtures(sessions, {});
    const listPage = sessionsApi.listPage;
    const pageSpy = vi.spyOn(sessionsApi, "listPage");
    const historySpy = vi.spyOn(sessionsApi, "list");
    const messagesSpy = vi.spyOn(sessionsApi, "getMessagePage");
    const view = renderPage();
    await screen.findByRole("heading", { name: "Lazy session 0" });
    expect(pageSpy).toHaveBeenCalledWith("codex", 50);
    expect(historySpy).not.toHaveBeenCalled();
    expect(screen.getByText("Lazy session 49")).toBeInTheDocument();
    expect(screen.queryByText("Lazy session 50")).not.toBeInTheDocument();

    const viewport = view.container.querySelector(
      "[data-radix-scroll-area-viewport]",
    )!;
    Object.defineProperties(viewport, {
      scrollHeight: { value: 2000, configurable: true },
      clientHeight: { value: 500, configurable: true },
    });
    let finishLoading!: () => void;
    const pendingPage = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    pageSpy.mockImplementationOnce(async (...args) => {
      await pendingPage;
      return listPage(...args);
    });
    fireEvent.scroll(viewport, { target: { scrollTop: 1400 } });
    const loading = await screen.findByRole("button", {
      name: "sessionManager.loadingMore",
    });
    expect(loading).toBeDisabled();
    expect(screen.getByText("Lazy session 49")).toBeInTheDocument();
    fireEvent.click(loading);
    fireEvent.scroll(viewport, { target: { scrollTop: 1450 } });
    expect(pageSpy).toHaveBeenCalledTimes(2);
    await act(async () => finishLoading());
    await screen.findByText("Lazy session 99");
    expect(
      screen.queryByRole("button", { name: "sessionManager.loadingMore" }),
    ).not.toBeInTheDocument();
    expect(pageSpy).toHaveBeenLastCalledWith("codex", 100);
    expect(screen.queryByText("Lazy session 100")).not.toBeInTheDocument();
    await waitFor(() => expect(messagesSpy).toHaveBeenCalledTimes(1));

    view.rerender(
      <QueryClientProvider client={view.client}>{null}</QueryClientProvider>,
    );
    view.rerender(
      <QueryClientProvider client={view.client}>
        <SessionManagerPage appId="codex" />
      </QueryClientProvider>,
    );
    await screen.findByText("Lazy session 99");
    expect(pageSpy).toHaveBeenCalledTimes(2);
    expect(messagesSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "sessionManager.loadMore" }),
    );
    await screen.findByText("Lazy session 119");
    expect(pageSpy).toHaveBeenLastCalledWith("codex", 150);
    expect(screen.getByText("sessionManager.allLoaded")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "sessionManager.loadMore" }),
    ).not.toBeInTheDocument();
    pageSpy.mockRestore();
    historySpy.mockRestore();
    messagesSpy.mockRestore();
  });

  it.each(["codex", "claude"])(
    "loads the rest of the selected %s conversation from the header without scrolling",
    async (providerId) => {
      const pages = vi.spyOn(sessionsApi, "getMessagePage");
      const list = vi.spyOn(sessionsApi, "listPage");
      const performance = vi.spyOn(sessionsApi, "getPerformance");
      const complete = vi.spyOn(sessionsApi, "getMessages");
      renderLongConversation(providerId);
      const all = await screen.findByRole("button", {
        name: "sessionManager.loadAllMessages",
      });
      const viewport = screen.getByRole("button", {
        name: "sessionManager.loadMoreMessages",
      }).parentElement!;
      expect(viewport).not.toContainElement(all);
      expect(currentToc()).toHaveLength(3);
      expect(pages).toHaveBeenCalledTimes(1);
      viewport.scrollTop = 123;
      fireEvent.click(all);
      await waitFor(() => expect(currentToc()).toHaveLength(7));
      expect(screen.getByLabelText("#7 Message 42")).toBeEnabled();
      expect(viewport.scrollTop).toBe(123);
      expect(pages.mock.calls).toEqual([
        [providerId, "/mock/long.jsonl", null],
        [providerId, "/mock/long.jsonl", { offset: 20, fileSize: 45 }],
        [providerId, "/mock/long.jsonl", { offset: 40, fileSize: 45 }],
      ]);
      expect(all).not.toBeInTheDocument();
      expect(
        within(viewport).getByText("sessionManager.allLoaded"),
      ).toBeInTheDocument();
      expect(list).toHaveBeenCalledTimes(1);
      expect(complete).not.toHaveBeenCalled();
      expect(performance).not.toHaveBeenCalled();
      pages.mockRestore();
      list.mockRestore();
      performance.mockRestore();
      complete.mockRestore();
    },
  );

  it.each(["stop", "switch"])(
    "does not request another page after %s during load all",
    async (action) => {
      const original = sessionsApi.getMessagePage;
      const pages = vi.spyOn(sessionsApi, "getMessagePage");
      const { client } = renderLongConversation();
      const all = await screen.findByRole("button", {
        name: "sessionManager.loadAllMessages",
      });
      const viewport = screen.getByRole("button", {
        name: "sessionManager.loadMoreMessages",
      }).parentElement!;
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      pages.mockImplementationOnce(async (...args) => {
        await pending;
        return original(...args);
      });
      fireEvent.click(all);
      const stop = await screen.findByRole("button", {
        name: "sessionManager.stopLoadingMessages",
      });
      fireEvent.scroll(viewport);
      expect(pages).toHaveBeenCalledTimes(2);
      if (action === "stop") {
        fireEvent.click(stop);
      } else {
        fireEvent.click(screen.getByText("Short chat"));
        await screen.findByRole("heading", { name: "Short chat" });
      }
      await act(async () => release());
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(
        pages.mock.calls.filter(([, path]) => path === "/mock/long.jsonl"),
      ).toHaveLength(2);
      if (action === "switch") {
        await waitFor(() => expect(currentToc()).toHaveLength(0));
        expect(
          screen.queryByText("sessionManager.loadAllMessages"),
        ).not.toBeInTheDocument();
        fireEvent.click(screen.getByText("Long chat"));
      }
      await waitFor(() => expect(currentToc()).toHaveLength(6));
      fireEvent.click(
        await screen.findByRole("button", {
          name: "sessionManager.loadAllMessages",
        }),
      );
      await waitFor(() => expect(currentToc()).toHaveLength(7));
      expect(pages).toHaveBeenLastCalledWith("codex", "/mock/long.jsonl", {
        offset: 40,
        fileSize: 45,
      });
      pages.mockRestore();
    },
  );

  it.each(["read error", "stalled cursor"])(
    "keeps messages and retries the same page after a %s",
    async (failure) => {
      const original = sessionsApi.getMessagePage;
      const pages = vi.spyOn(sessionsApi, "getMessagePage");
      renderLongConversation();
      const all = await screen.findByRole("button", {
        name: "sessionManager.loadAllMessages",
      });
      pages
        .mockImplementationOnce(original)
        .mockImplementationOnce(async (_provider, _path, cursor) => {
          if (failure === "read error")
            throw new Error("temporary read failure");
          return { messages: [], nextCursor: cursor };
        });
      fireEvent.click(all);
      const retry = await screen.findByRole("button", {
        name: "sessionManager.retryAllMessages",
      });
      expect(currentToc()).toHaveLength(6);
      expect(pages).toHaveBeenCalledTimes(3);
      fireEvent.click(retry);
      await waitFor(() => expect(currentToc()).toHaveLength(7));
      expect(pages.mock.calls.map(([, , cursor]) => cursor?.offset)).toEqual([
        undefined,
        20,
        40,
        40,
      ]);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      pages.mockRestore();
    },
  );

  it.each(["codex", "claude"])(
    "reads %s messages in pages and computes performance only on demand",
    async (providerId) => {
      const sourcePath = `/mock/${providerId}/paged.jsonl`;
      setSessionFixtures(
        [
          {
            providerId,
            sourcePath,
            sessionId: "paged",
            title: "Paged conversation",
          },
        ],
        {
          [`${providerId}:${sourcePath}`]: Array.from(
            { length: 45 },
            (_, index) => ({ role: "user", content: `Message ${index}` }),
          ),
        },
      );
      const getMessagePage = sessionsApi.getMessagePage;
      const pagesSpy = vi.spyOn(sessionsApi, "getMessagePage");
      const completeSpy = vi.spyOn(sessionsApi, "getMessages");
      const performanceSpy = vi.spyOn(sessionsApi, "getPerformance");
      renderPage(providerId);
      await screen.findByRole("heading", { name: "Paged conversation" });
      const more = await screen.findByRole("button", {
        name: "sessionManager.loadMoreMessages",
      });
      await waitFor(() => expect(more).not.toBeDisabled());
      expect(pagesSpy).toHaveBeenCalledTimes(1);
      expect(pagesSpy).toHaveBeenLastCalledWith(providerId, sourcePath, null);
      expect(completeSpy).not.toHaveBeenCalled();
      expect(performanceSpy).not.toHaveBeenCalled();

      const viewport = more.parentElement!;
      Object.defineProperties(viewport, {
        scrollHeight: { value: 2000, configurable: true },
        clientHeight: { value: 500, configurable: true },
      });
      let finishLoading!: () => void;
      const pendingPage = new Promise<void>((resolve) => {
        finishLoading = resolve;
      });
      pagesSpy.mockImplementationOnce(async (...args) => {
        await pendingPage;
        return getMessagePage(...args);
      });
      fireEvent.scroll(viewport, { target: { scrollTop: 1400 } });
      const loading = await screen.findByRole("button", {
        name: "sessionManager.loadingMore",
      });
      expect(loading).toBeDisabled();
      fireEvent.click(loading);
      fireEvent.scroll(viewport, { target: { scrollTop: 1450 } });
      expect(pagesSpy).toHaveBeenCalledTimes(2);
      await act(async () => finishLoading());
      await waitFor(() =>
        expect(pagesSpy).toHaveBeenLastCalledWith(providerId, sourcePath, {
          offset: 20,
          fileSize: 45,
        }),
      );
      await waitFor(() => expect(more).not.toBeDisabled());
      expect(performanceSpy).not.toHaveBeenCalled();
      fireEvent.click(more);
      await waitFor(() =>
        expect(pagesSpy).toHaveBeenLastCalledWith(providerId, sourcePath, {
          offset: 40,
          fileSize: 45,
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole("button", {
            name: "sessionManager.loadMoreMessages",
          }),
        ).not.toBeInTheDocument(),
      );
      expect(completeSpy).not.toHaveBeenCalled();
      expect(performanceSpy).not.toHaveBeenCalled();
      expect(
        within(viewport).getByText("sessionManager.allLoaded"),
      ).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: "sessionManager.loadPerformance" }),
      );
      await waitFor(() => expect(performanceSpy).toHaveBeenCalledTimes(1));
      expect(performanceSpy).toHaveBeenLastCalledWith(providerId, sourcePath);
      pagesSpy.mockRestore();
      completeSpy.mockRestore();
      performanceSpy.mockRestore();
    },
  );

  it("keeps the open conversation mounted until the worker returns results", async () => {
    let respond!: (matches: number[]) => void;
    vi.stubGlobal(
      "Worker",
      class {
        onmessage?: (event: {
          data: { query: string; matches: number[] };
        }) => void;
        postMessage({ query }: { query: string }) {
          respond = (matches) => this.onmessage?.({ data: { query, matches } });
        }
        terminate() {}
      },
    );
    try {
      setSessionFixtures(
        [
          {
            sessionId: "one",
            providerId: "codex",
            title: "Open chat",
            sourcePath: "/mock/open.jsonl",
          },
        ],
        {},
      );
      renderPage();
      const heading = await screen.findByRole("heading", { name: "Open chat" });
      fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
      fireEvent.click(screen.getByRole("button", { name: /全选当前/i }));
      const remove = screen.getByRole("button", { name: /批量删除/i });
      expect(remove).toBeEnabled();
      const search = screen.getByPlaceholderText(
        "sessionManager.searchPlaceholder",
      );
      fireEvent.change(search, { target: { value: "open" } });
      expect(heading).toBeInTheDocument();
      await waitFor(() => expect(respond).toBeDefined());
      expect(heading).toBeInTheDocument();
      expect(remove).toBeDisabled();
      act(() => respond([0]));
      expect(remove).toBeEnabled();
      expect(heading).toBeInTheDocument();
      fireEvent.change(search, { target: { value: "missing" } });
      expect(heading).toBeInTheDocument();
      act(() => respond([]));
      expect(remove).toBeDisabled();
      expect(heading).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("searches unloaded history and restores the recent page when search is cleared", async () => {
    setSessionFixtures(
      Array.from(
        { length: 60 },
        (_, index): SessionMeta => ({
          providerId: "codex",
          sessionId: `search-${index}`,
          title: index === 59 ? "Hidden archive needle" : `Recent ${index}`,
          lastActiveAt: 60 - index,
        }),
      ),
      {},
    );
    const historySpy = vi.spyOn(sessionsApi, "list");
    renderPage();
    await screen.findByRole("heading", { name: "Recent 0" });
    expect(screen.queryByText("Hidden archive needle")).not.toBeInTheDocument();
    expect(historySpy).not.toHaveBeenCalled();
    fireEvent.change(
      screen.getByPlaceholderText("sessionManager.searchPlaceholder"),
      { target: { value: "needle" } },
    );
    await screen.findByRole("heading", { name: "Hidden archive needle" });
    expect(historySpy).toHaveBeenCalledTimes(1);
    closeSearch();
    await screen.findByRole("heading", { name: "Recent 0" });
    expect(screen.queryByText("Hidden archive needle")).not.toBeInTheDocument();
    historySpy.mockRestore();
  });

  it("hides AGY from the filter while retaining its history in All and can show it again", async () => {
    setSessionFixtures(
      [
        { providerId: "agy", sessionId: "agy-visible", title: "AGY history" },
        {
          providerId: "codex",
          sessionId: "codex-visible",
          title: "Codex history",
        },
      ],
      {},
    );
    const { client, rerender } = renderPage("agy", {
      ...DEFAULT_VISIBLE_APPS,
      agy: false,
    });

    expect((await screen.findAllByText("AGY history")).length).toBeGreaterThan(
      0,
    );
    expect(
      (await screen.findAllByText("Codex history")).length,
    ).toBeGreaterThan(0);
    await userEvent.click(
      screen.getByRole("combobox", { name: /供应商筛选/i }),
    );
    expect(
      await screen.findByRole("option", { name: /Codex$/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /apps\.agy$/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    rerender(
      <QueryClientProvider client={client}>
        <SessionManagerPage appId="agy" visibleApps={DEFAULT_VISIBLE_APPS} />
      </QueryClientProvider>,
    );
    await switchProviderFilter(/apps\.agy/);
    await waitFor(() =>
      expect(screen.queryByText("Codex history")).not.toBeInTheDocument(),
    );
    expect(screen.getAllByText("AGY history").length).toBeGreaterThan(0);
  });

  it("surfaces a relative Pi sessionDir instead of presenting an empty scan as authoritative", async () => {
    const discovery = vi.spyOn(piApi, "getSessionDiscovery").mockResolvedValue({
      status: "requires_project_context",
      configuredPath: ".pi/sessions",
    });

    renderPage("pi");

    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(".pi/sessions");
    expect(discovery).toHaveBeenCalledTimes(1);
    discovery.mockRestore();
  });

  it("deletes the selected session and selects the next visible session", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /删除会话/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(/Alpha Session/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /删除会话/i }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Beta Session" }),
      ).toBeInTheDocument(),
    );

    expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument();
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(toastSuccessMock).toHaveBeenCalled();
  });

  it("removes a deleted session from filtered search results", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    openSearch();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Alpha" },
    });

    await screen.findByRole("button", { name: /Alpha Session/i });

    fireEvent.click(screen.getByRole("button", { name: /删除会话/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /删除会话/i }));

    await waitFor(() =>
      expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument(),
    );

    expect(
      screen.getByText("sessionManager.selectSession"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("sessionManager.emptySession"),
    ).not.toBeInTheDocument();
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(toastSuccessMock).toHaveBeenCalled();
  });

  it("restores batch delete controls when deleteMany rejects", async () => {
    const deleteManySpy = vi
      .spyOn(sessionsApi, "deleteMany")
      .mockRejectedValueOnce(new Error("network error"));

    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
    fireEvent.click(screen.getByRole("button", { name: /全选当前/i }));
    fireEvent.click(screen.getByRole("button", { name: /批量删除/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: /删除所选会话/i }),
    );

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith("network error"),
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /批量删除/i }),
      ).not.toBeDisabled(),
    );

    deleteManySpy.mockRestore();
  });

  it("keeps the exit batch mode button visible when search hides all sessions", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
    openSearch();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "NoSuchSession" },
    });

    await waitFor(() => expect(screen.queryByText("Alpha Session")).toBeNull());

    expect(screen.getByRole("button", { name: /退出批量管理/i })).toBeVisible();
  });

  it("drops hidden selections when search narrows the result set", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
    fireEvent.click(screen.getByRole("button", { name: /全选当前/i }));

    expect(screen.getByText("已选 3 项")).toBeInTheDocument();

    openSearch();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Alpha" },
    });

    await screen.findByRole("button", { name: /Alpha Session/i });
    await waitFor(() =>
      expect(screen.queryByText("Beta Session")).not.toBeInTheDocument(),
    );

    closeSearch();

    await waitFor(() =>
      expect(screen.getByText("已选 1 项")).toBeInTheDocument(),
    );
  });

  it("removes successfully deleted sessions from the UI before refetch completes", async () => {
    const view = renderPage();
    let resolveInvalidate!: () => void;
    const invalidateSpy = vi
      .spyOn(view.client, "invalidateQueries")
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveInvalidate = () => resolve(undefined);
          }),
      );

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
    fireEvent.click(screen.getByRole("button", { name: /全选当前/i }));
    fireEvent.click(screen.getByRole("button", { name: /批量删除/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: /删除所选会话/i }),
    );

    await waitFor(() => {
      expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument();
      expect(screen.queryByText("Beta Session")).not.toBeInTheDocument();
    });

    await act(async () => {
      resolveInvalidate();
    });
    invalidateSpy.mockRestore();
  });

  it("switches to grouped view collapsed by default and shows collapse control", async () => {
    renderPage("all");

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Claude Session" }),
      ).toBeInTheDocument(),
    );

    await switchToGroupedView();

    expect(
      screen.getByRole("button", { name: /全部收起/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /展开或折叠 codex 供应商分组/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /展开或折叠 claude 供应商分组/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /展开或折叠 codex 目录分组/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Alpha Session/ }),
    ).not.toBeInTheDocument();
  });

  it("persists manual expansion and collapses all grouped sessions", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    await switchToGroupedView();
    expandDirectoryGroup("codex", "codex");

    expect(
      screen.getByRole("button", { name: /展开或折叠 codex 目录分组/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Alpha Session/ }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        JSON.parse(window.localStorage.getItem(GROUP_EXPANSION_STORAGE_KEY)!),
      ).toEqual({
        expandedProviderIds: ["codex"],
        expandedDirectoryKeys: ["codex:/mock/codex"],
      }),
    );

    collapseAllGroups();

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /展开或折叠 codex 目录分组/ }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        JSON.parse(window.localStorage.getItem(GROUP_EXPANSION_STORAGE_KEY)!),
      ).toEqual({
        expandedProviderIds: [],
        expandedDirectoryKeys: [],
      }),
    );
  });

  it("keeps filtered grouped sessions collapsed until expanding the group", async () => {
    renderPage("all");

    await waitFor(() =>
      expect(screen.getByText("Alpha Session")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: /Alpha Session/ }));
    await switchToGroupedView();
    await switchProviderFilter(/Claude Code/i);

    await waitFor(() =>
      expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument(),
    );

    expect(
      screen.getByRole("heading", { name: "Claude Session" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /展开或折叠 claude 供应商分组/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /展开或折叠 claude 目录分组/ }),
    ).not.toBeInTheDocument();

    expandDirectoryGroup("claude", "claude");

    expect(
      screen.getByRole("button", { name: /展开或折叠 claude 目录分组/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Claude Session/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Gamma Session")).not.toBeInTheDocument();
  });

  it("supports batch deletion from grouped view", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    await switchToGroupedView();
    fireEvent.click(screen.getByRole("button", { name: /批量管理/i }));
    fireEvent.click(screen.getByRole("button", { name: /全选当前/i }));
    fireEvent.click(screen.getByRole("button", { name: /批量删除/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: /删除所选会话/i }),
    );

    await waitFor(() => {
      expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument();
      expect(screen.queryByText("Beta Session")).not.toBeInTheDocument();
      expect(screen.queryByText("Gamma Session")).not.toBeInTheDocument();
    });

    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(toastSuccessMock).toHaveBeenCalled();
  });

  it("selects visible deletable sessions by provider group in grouped batch mode", async () => {
    renderPage("all");

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Claude Session" }),
      ).toBeInTheDocument(),
    );

    await enterGroupedBatchMode();

    const codexProviderCheckbox = screen.getByRole("checkbox", {
      name: /选择 codex 供应商分组内会话/,
    });
    const claudeProviderCheckbox = screen.getByRole("checkbox", {
      name: /选择 claude 供应商分组内会话/,
    });

    fireEvent.click(codexProviderCheckbox);

    expect(codexProviderCheckbox).toBeChecked();
    expect(claudeProviderCheckbox).not.toBeChecked();
    expect(screen.getByText("已选 3 项")).toBeInTheDocument();

    fireEvent.click(codexProviderCheckbox);

    expect(codexProviderCheckbox).not.toBeChecked();
    expect(screen.getByText("已选 0 项")).toBeInTheDocument();
  });

  it("selects visible deletable sessions by directory group and marks the provider as mixed", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    await enterGroupedBatchMode();
    expandDirectoryGroup("codex", "codex");

    const providerCheckbox = screen.getByRole("checkbox", {
      name: /选择 codex 供应商分组内会话/,
    });
    const codexDirectoryCheckbox = screen.getByRole("checkbox", {
      name: /选择 codex 目录分组内会话/,
    });

    fireEvent.click(codexDirectoryCheckbox);

    expect(codexDirectoryCheckbox).toBeChecked();
    expect(providerCheckbox).toHaveAttribute("aria-checked", "mixed");
    expect(screen.getByText("已选 2 项")).toBeInTheDocument();
  });

  it("marks grouped batch checkboxes as mixed when only one session is selected", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    await enterGroupedBatchMode();
    expandDirectoryGroup("codex", "codex");

    fireEvent.click(screen.getAllByRole("checkbox", { name: "选择会话" })[0]);

    expect(
      screen.getByRole("checkbox", {
        name: /选择 codex 供应商分组内会话/,
      }),
    ).toHaveAttribute("aria-checked", "mixed");
    expect(
      screen.getByRole("checkbox", { name: /选择 codex 目录分组内会话/ }),
    ).toHaveAttribute("aria-checked", "mixed");
    expect(screen.getByText("已选 1 项")).toBeInTheDocument();
  });

  it("batch deletes only sessions selected from a grouped directory", async () => {
    renderPage();

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Alpha Session" }),
      ).toBeInTheDocument(),
    );

    await enterGroupedBatchMode();
    expandDirectoryGroup("codex", "codex");
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /选择 codex 目录分组内会话/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /批量删除/i }));

    const dialog = screen.getByTestId("confirm-dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: /删除所选会话/i }),
    );

    await waitFor(() => {
      expect(screen.queryByText("Alpha Session")).not.toBeInTheDocument();
      expect(screen.queryByText("Beta Session")).not.toBeInTheDocument();
    });

    expect(
      screen.getByRole("button", { name: /展开或折叠 未知目录 目录分组/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("checkbox", { name: "选择会话" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /展开或折叠 未知目录 目录分组/ }),
    );
    expect(
      screen.getByRole("checkbox", { name: "选择会话" }),
    ).toBeInTheDocument();
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(toastSuccessMock).toHaveBeenCalled();
  });
});
