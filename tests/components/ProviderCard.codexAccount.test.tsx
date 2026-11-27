import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProviderCard } from "@/components/providers/ProviderCard";
import type { Provider } from "@/types";
import { createTestQueryClient } from "../utils/testQueryClient";

const codexQuotaFooterProps = vi.hoisted(() => vi.fn());
const usageQuery = vi.hoisted(() => vi.fn(() => ({ data: undefined })));

vi.mock("@/components/providers/ProviderActions", () => ({
  ProviderActions: (props: {
    onDuplicate?: () => void;
    onConfigureUsage?: () => void;
  }) => (
    <>
      {props.onDuplicate ? (
        <button onClick={props.onDuplicate}>duplicate-provider</button>
      ) : null}
      {props.onConfigureUsage ? (
        <button onClick={props.onConfigureUsage}>configure-usage</button>
      ) : null}
    </>
  ),
}));

vi.mock("@/components/ProviderIcon", () => ({
  ProviderIcon: () => null,
}));

vi.mock("@/components/UsageFooter", () => ({ default: () => null }));
vi.mock("@/components/SubscriptionQuotaFooter", () => ({
  default: () => null,
}));
vi.mock("@/components/CopilotQuotaFooter", () => ({ default: () => null }));
vi.mock("@/components/CodexOauthQuotaFooter", () => ({
  default: (props: unknown) => {
    codexQuotaFooterProps(props);
    return <div>codex-oauth-quota</div>;
  },
}));
vi.mock("@/components/XaiOauthQuotaFooter", () => ({ default: () => null }));

vi.mock("@/lib/query/failover", () => ({
  useProviderHealth: () => ({ data: undefined }),
}));

vi.mock("@/lib/query/queries", () => ({
  useUsageQuery: usageQuery,
}));

function renderCard(
  provider: Provider,
  options: {
    isCurrent?: boolean;
    onEdit?: (provider: Provider) => void;
    onConfigureUsage?: (provider: Provider) => void;
  } = {},
) {
  const queryClient = createTestQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <ProviderCard
        provider={provider}
        appId="codex"
        isCurrent={options.isCurrent ?? false}
        onSwitch={vi.fn()}
        onEdit={options.onEdit ?? vi.fn()}
        onDelete={vi.fn()}
        onConfigureUsage={options.onConfigureUsage ?? vi.fn()}
        onOpenWebsite={vi.fn()}
        onDuplicate={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("ProviderCard Codex Official account identity", () => {
  it("does not poll or configure quota for a legacy managed account", () => {
    renderCard({
      id: "legacy-managed",
      name: "Legacy managed account",
      category: "official",
      settingsConfig: { auth: {}, config: "" },
      meta: {
        authBinding: {
          source: "managed_account",
          authProvider: "codex_oauth",
          accountId: "old-account",
        },
        usage_script: {
          enabled: true,
          language: "javascript",
          code: "",
          templateType: "official_subscription",
        },
      },
    });
    expect(usageQuery).toHaveBeenLastCalledWith(
      "legacy-managed",
      "codex",
      expect.objectContaining({ enabled: false }),
    );
    expect(screen.queryByText("configure-usage")).not.toBeInTheDocument();
  });

  it("keeps the provider name on the native card and explains its login", () => {
    renderCard({
      id: "codex-official",
      name: "OpenAI Official",
      category: "official",
      settingsConfig: { auth: {}, config: "" },
    });

    expect(
      screen.getByRole("heading", { name: "OpenAI Official" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("账号会随 Codex CLI 当前登录变化"),
    ).toBeInTheDocument();
    expect(screen.queryByText("codex-oauth-quota")).not.toBeInTheDocument();
  });

  it("shows a manual note instead of generated account guidance", () => {
    renderCard({
      id: "codex-official",
      name: "OpenAI Official",
      notes: "Primary work provider",
      category: "official",
      settingsConfig: { auth: {}, config: "" },
    });

    expect(screen.getByText("Primary work provider")).toBeInTheDocument();
    expect(
      screen.queryByText("账号会随 Codex CLI 当前登录变化"),
    ).not.toBeInTheDocument();
  });

  it("treats a legacy unbound Official card as follow-login", () => {
    const provider: Provider = {
      id: "legacy-unbound",
      name: "Legacy Official",
      category: "official",
      settingsConfig: { auth: {}, config: "" },
      meta: { providerType: "codex_oauth" },
    };
    renderCard(provider, { isCurrent: true });

    expect(screen.getByText("configure-usage")).toBeInTheDocument();
    expect(
      screen.getByText("账号会随 Codex CLI 当前登录变化"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "选择账号" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "duplicate-provider" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("codex-oauth-quota")).not.toBeInTheDocument();
    expect(codexQuotaFooterProps).not.toHaveBeenCalled();
  });

  it("does not label a stored API-key card as follow-login", () => {
    renderCard({
      id: "legacy-api-key",
      name: "Legacy API Key",
      category: "official",
      settingsConfig: {
        auth: { OPENAI_API_KEY: "sk-stored" },
        config: "",
      },
    });

    expect(
      screen.queryByText("账号会随 Codex CLI 当前登录变化"),
    ).not.toBeInTheDocument();
  });
});
