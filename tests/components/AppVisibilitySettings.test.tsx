import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppVisibilitySettings } from "@/components/settings/AppVisibilitySettings";
import { DEFAULT_VISIBLE_APPS } from "@/config/appConfig";

describe("AppVisibilitySettings", () => {
  it("allows AGY to be the only visible configuration app", () => {
    const onChange = vi.fn();
    const visibleApps = {
      claude: false,
      "claude-desktop": false,
      codex: false,
      agy: true,
      gemini: false,
      grokbuild: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      pi: false,
      mcode: false,
    };
    render(
      <AppVisibilitySettings
        settings={{
          showInTray: true,
          minimizeToTrayOnClose: true,
          language: "zh",
          visibleApps,
        }}
        onChange={onChange}
      />,
    );

    const claude = screen.getByRole("button", { name: /apps\.claudeCode$/ });
    expect(claude).toBeEnabled();

    const agy = screen.getByRole("button", { name: /apps\.agy$/ });
    expect(agy).toBeDisabled();
    expect(agy).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(agy);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(claude);
    expect(onChange).toHaveBeenCalledWith({
      visibleApps: { ...visibleApps, claude: true },
    });
  });

  it("can restore a hidden AGY entry without changing other visibility settings", () => {
    const onChange = vi.fn();
    render(
      <AppVisibilitySettings
        settings={{
          showInTray: true,
          minimizeToTrayOnClose: true,
          language: "zh",
          visibleApps: { ...DEFAULT_VISIBLE_APPS, agy: false },
        }}
        onChange={onChange}
      />,
    );

    const agy = screen.getByRole("button", { name: /apps\.agy$/ });
    expect(agy).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(agy);
    expect(onChange).toHaveBeenCalledWith({
      visibleApps: DEFAULT_VISIBLE_APPS,
    });
  });
});
