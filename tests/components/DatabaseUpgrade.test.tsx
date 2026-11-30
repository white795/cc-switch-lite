import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DatabaseUpgrade } from "@/components/DatabaseUpgrade";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ exit: vi.fn() }));

const payload = {
  path: "/test/cc-switch.db",
  error: "Database version is newer than supported",
  db_version: 21,
  supported_version: 20,
};

describe("DatabaseUpgrade manual updates", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(undefined);
  });

  it("shows the incompatible database without checking or installing updates", () => {
    render(<DatabaseUpgrade payload={payload} />);

    expect(screen.getByText(payload.path)).toBeInTheDocument();
    expect(screen.getByText(payload.error)).toBeInTheDocument();
    expect(
      screen.getByText("数据库版本 v21 · 应用支持 v20"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开发布页" })).toBeEnabled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("opens the manual release page only after a click", async () => {
    render(<DatabaseUpgrade payload={payload} />);

    fireEvent.click(screen.getByRole("button", { name: "打开发布页" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("check_for_updates"),
    );
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("reports an opening failure and allows another attempt", async () => {
    vi.mocked(invoke).mockRejectedValueOnce(new Error("Cannot open browser"));
    render(<DatabaseUpgrade payload={payload} />);

    fireEvent.click(screen.getByRole("button", { name: "打开发布页" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cannot open browser",
    );

    fireEvent.click(screen.getByRole("button", { name: "打开发布页" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
