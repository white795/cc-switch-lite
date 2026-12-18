import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestLogTable } from "@/components/usage/RequestLogTable";
import type { UsageRangeSelection } from "@/types/usage";

const useRequestLogsMock = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: {
        defaultValue?: string;
      },
    ) => options?.defaultValue ?? key,
    i18n: {
      resolvedLanguage: "en",
      language: "en",
    },
  }),
}));

vi.mock("@/lib/query/usage", () => ({
  useRequestLogs: (args: unknown) => useRequestLogsMock(args),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => <input {...props} />,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => <div>{children}</div>,
  SelectTrigger: ({ children, ...props }: any) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  SelectValue: ({ placeholder }: any) => <span>{placeholder ?? null}</span>,
  SelectContent: () => null,
  SelectItem: () => null,
}));

vi.mock("@/components/ui/table", () => ({
  Table: ({ children }: any) => <table>{children}</table>,
  TableBody: ({ children }: any) => <tbody>{children}</tbody>,
  TableCell: ({ children, ...props }: any) => <td {...props}>{children}</td>,
  TableHead: ({ children, ...props }: any) => <th {...props}>{children}</th>,
  TableHeader: ({ children }: any) => <thead>{children}</thead>,
  TableRow: ({ children }: any) => <tr>{children}</tr>,
}));

describe("RequestLogTable", () => {
  beforeEach(() => {
    useRequestLogsMock.mockReset();
    useRequestLogsMock.mockImplementation(
      ({ page = 0, pageSize = 20 }: { page?: number; pageSize?: number }) => ({
        data: {
          data: [],
          total: 120,
          page,
          pageSize,
        },
        isLoading: false,
      }),
    );
  });

  it("groups unknown and missing Codex modes as standard without labeling other sources", () => {
    const base = {
      appType: "codex",
      dataSource: "codex_session",
      model: "gpt-test",
      createdAt: 1,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      totalCostUsd: "1.00",
      costMultiplier: "1.0",
      latencyMs: 0,
    };
    useRequestLogsMock.mockReturnValue({
      data: {
        data: [
          {
            ...base,
            requestId: "fast",
            serviceTier: "priority",
            costMultiplier: "2.5",
          },
          {
            ...base,
            requestId: "business",
            serviceTier: "priority",
            costMultiplier: "1",
            fastRateKnown: true,
          },
          {
            ...base,
            requestId: "unpriced",
            serviceTier: "priority",
            fastRateKnown: false,
          },
          { ...base, requestId: "standard", serviceTier: "default" },
          { ...base, requestId: "unknown", serviceTier: "unknown" },
          { ...base, requestId: "missing" },
          { ...base, requestId: "proxy", dataSource: "proxy" },
          {
            ...base,
            requestId: "claude",
            appType: "claude",
            dataSource: "session_log",
          },
          ...["priority", "default", "unknown"].map((serviceTier) => ({
            ...base,
            requestId: `review-${serviceTier}`,
            model: "codex-auto-review",
            serviceTier,
            totalCostUsd: "0",
          })),
        ],
        total: 11,
      },
      isLoading: false,
    });
    render(
      <RequestLogTable
        range={{ preset: "today" }}
        rangeLabel="Today"
        refreshIntervalMs={0}
      />,
    );
    expect(screen.getAllByText("usage.serviceTier.fast")).toHaveLength(3);
    expect(screen.getAllByText("usage.serviceTier.standard")).toHaveLength(3);
    expect(
      screen.queryByText("usage.serviceTier.unknown"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTitle("usage.serviceTier.fastHint")).toHaveLength(2);
    expect(screen.getByText("×2.5")).toBeInTheDocument();
    expect(screen.getByText("×1")).toBeInTheDocument();
    expect(
      screen.getByTitle("usage.serviceTier.unverifiedHint"),
    ).toHaveTextContent("×?");
    expect(screen.getAllByTitle("usage.serviceTier.hint")).toHaveLength(3);
    expect(screen.getAllByText("codex-auto-review")).toHaveLength(3);
  });

  it("distinguishes imported placeholder times from measured zeroes", () => {
    const session = {
      requestId: "missing",
      appType: "agy",
      dataSource: "agy_session",
      createdAt: 1,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      latencyMs: 0,
    };
    useRequestLogsMock.mockReturnValue({
      data: {
        data: [
          session,
          {
            ...session,
            requestId: "proxy",
            dataSource: "proxy",
            firstTokenMs: 0,
          },
          {
            ...session,
            requestId: "timed",
            sessionTiming: {
              elapsedMs: 1500,
              firstTokenMs: 500,
              generationMs: 1000,
              outputTokens: 20,
            },
          },
        ],
        total: 3,
      },
    });
    render(
      <RequestLogTable
        range={{ preset: "today" }}
        rangeLabel="Today"
        appType="all"
        refreshIntervalMs={0}
      />,
    );
    expect(screen.getByRole("cell", { name: "— / —" })).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "0 ms / 0 ms" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "1.5 s / 500 ms 20 tok/s" }),
    ).toBeInTheDocument();
    expect(screen.getByText("20 tok/s")).toBeInTheDocument();
  });

  it("resets pagination when the dashboard range changes", async () => {
    const initialRange: UsageRangeSelection = { preset: "today" };
    const nextRange: UsageRangeSelection = {
      preset: "custom",
      customStartDate: 1_710_000_000,
      customEndDate: 1_710_086_400,
    };

    const { rerender } = render(
      <RequestLogTable
        range={initialRange}
        rangeLabel="Today"
        appType="all"
        refreshIntervalMs={0}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "2" }));

    await waitFor(() => {
      expect(useRequestLogsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          range: initialRange,
        }),
      );
    });

    rerender(
      <RequestLogTable
        range={nextRange}
        rangeLabel="Custom"
        appType="all"
        refreshIntervalMs={0}
      />,
    );

    await waitFor(() => {
      expect(useRequestLogsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 0,
          range: nextRange,
        }),
      );
    });
  });

  it("resets pagination when the dashboard app filter changes", async () => {
    const range: UsageRangeSelection = { preset: "today" };
    const { rerender } = render(
      <RequestLogTable
        range={range}
        rangeLabel="Today"
        appType="all"
        refreshIntervalMs={0}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "2" }));

    await waitFor(() => {
      expect(useRequestLogsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 1,
          range,
        }),
      );
    });

    rerender(
      <RequestLogTable
        range={range}
        rangeLabel="Today"
        appType="claude"
        refreshIntervalMs={0}
      />,
    );

    await waitFor(() => {
      expect(useRequestLogsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          page: 0,
          range,
        }),
      );
    });
  });
});
