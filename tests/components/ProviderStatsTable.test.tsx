import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import i18n from "i18next";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { ProviderStatsTable } from "@/components/usage/ProviderStatsTable";
import { useProviderStats } from "@/lib/query/usage";
import zh from "@/i18n/locales/zh.json";
import type { ProviderStats, UsageRangeSelection } from "@/types/usage";
import { server } from "../msw/server";

const range: UsageRangeSelection = {
  preset: "custom",
  customStartDate: 1000,
  customEndDate: 2000,
};
const rows: ProviderStats[] = [
  {
    providerId: "shared",
    appType: "claude",
    providerName: "Claude provider",
    requestCount: 104,
    totalTokens: 3000,
    totalCost: "2.04",
    successRate: 100,
    performance: {
      app: "claude",
      model: "",
      medianFirstMs: 2000,
      firstSamples: 2,
      tokensPerSecond: 16.25,
      speedSamples: 2,
    },
  },
  {
    providerId: "shared",
    appType: "codex",
    providerName: "Codex provider",
    requestCount: 2,
    totalTokens: 500,
    totalCost: "0.03",
    successRate: 100,
    performance: {
      app: "codex",
      model: "",
      medianFirstMs: 5000,
      firstSamples: 1,
      tokensPerSecond: 10,
      speedSamples: 1,
    },
  },
  {
    providerId: "missing",
    appType: "claude",
    providerName: "No timing",
    requestCount: 50,
    totalTokens: 1000,
    totalCost: "1",
    successRate: 100,
  },
];

describe("ProviderStatsTable", () => {
  beforeEach(() => {
    i18n.addResourceBundle(
      "zh",
      "translation",
      { usage: zh.usage, performance: zh.performance },
      true,
      true,
    );
  });

  it("shows native performance samples and leaves missing timing unavailable", async () => {
    server.use(
      http.post("http://tauri.local/get_provider_stats", () =>
        HttpResponse.json(rows),
      ),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <ProviderStatsTable range={range} refreshIntervalMs={0} />
      </QueryClientProvider>,
    );
    const claude = await screen.findByRole("row", { name: /Claude provider/ });
    expect(
      screen.getByRole("columnheader", { name: "性能信息" }),
    ).toBeInTheDocument();
    expect(claude).toHaveTextContent(
      "首块中位数 ≈2 s (2) · 含等待 ≈16.3 tok/s (2)",
    );
    expect(
      screen.getByRole("row", { name: /Codex provider/ }),
    ).toHaveTextContent("整轮 首字中位数 5 s (1) · 正文 ≈10 tok/s (1)");
    const missing = screen.getByRole("row", { name: /No timing/ });
    expect(within(missing).getAllByRole("cell").at(-1)).toHaveTextContent(
      /^—$/,
    );
    expect(screen.queryByText("平均延迟")).not.toBeInTheDocument();
    client.clear();
  });

  it("keeps dropdown queries cheap and caches performance separately with the same filters", async () => {
    const calls: unknown[] = [];
    server.use(
      http.post(
        "http://tauri.local/get_provider_stats",
        async ({ request }) => {
          const body = await request.json();
          calls.push(body);
          const enriched =
            body &&
            typeof body === "object" &&
            "includePerformance" in body &&
            body.includePerformance === true;
          return HttpResponse.json(
            rows.map(({ performance, ...row }) =>
              enriched ? { ...row, performance } : row,
            ),
          );
        },
      ),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    function Options() {
      const { data } = useProviderStats(
        range,
        { providerName: "p1", model: "m1" },
        { refetchInterval: false },
      );
      return <output data-testid="options">{data?.[0]?.providerName}</output>;
    }
    render(
      <QueryClientProvider client={client}>
        <Options />
        <ProviderStatsTable
          range={range}
          providerName="p1"
          model="m1"
          refreshIntervalMs={0}
        />
      </QueryClientProvider>,
    );
    await screen.findByRole("row", { name: /Claude provider/ });
    await waitFor(() =>
      expect(screen.getByTestId("options")).toHaveTextContent(
        "Claude provider",
      ),
    );
    expect(calls).toHaveLength(2);
    expect(calls).toEqual(
      expect.arrayContaining([
        { startDate: 1000, endDate: 2000, providerName: "p1", model: "m1" },
        {
          startDate: 1000,
          endDate: 2000,
          providerName: "p1",
          model: "m1",
          includePerformance: true,
        },
      ]),
    );
    const cached = client.getQueriesData<ProviderStats[]>({
      queryKey: ["usage", "provider-stats"],
    });
    expect(cached).toHaveLength(2);
    expect(cached.filter(([, data]) => data?.[0]?.performance)).toHaveLength(1);
    client.clear();
  });
});
