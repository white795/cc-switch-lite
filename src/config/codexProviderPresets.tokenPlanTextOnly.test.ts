import { describe, expect, it } from "vitest";

import { codexProviderPresets } from "./codexProviderPresets";

// 这些 Token Plan 在 Codex 中依赖 Responses → Chat 转换，Lite 已移除其预设。
const routedTokenPlanPresets = [
  "Baidu Qianfan Token Plan",
  "FluxA Token Plan",
  "Tencent Token Plan Enterprise Pro",
  "Tencent Token Plan Enterprise Pro (Intl)",
];

describe("Codex Lite Token Plan and native DeepSeek presets", () => {
  it.each(routedTokenPlanPresets)(
    "excludes the routing-dependent %s preset",
    (name) => {
      const preset = codexProviderPresets.find((p) => p.name === name);
      expect(preset, name).toBeUndefined();
    },
  );

  it("distinguishes official V4.1 Flash vision from text-only V4 Pro", () => {
    const preset = codexProviderPresets.find((p) => p.name === "DeepSeek");
    expect(preset).toBeDefined();
    expect(
      preset!.modelCatalog?.find((row) => row.model === "deepseek-flash")
        ?.inputModalities,
    ).toEqual(["text", "image"]);
    expect(
      preset!.modelCatalog?.find((row) => row.model === "deepseek-v4-pro")
        ?.inputModalities,
    ).toEqual(["text"]);
  });
});
