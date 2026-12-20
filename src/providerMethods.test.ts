import { describe, expect, it } from "vitest";
import { PROVIDER_VENDORS, providerMethod, providerPickerEntries, providerVendor } from "./providerMethods";
import type { AiProviderId, AiProviderProfile } from "./types";

const profile = (id: AiProviderId, display_name: string): AiProviderProfile => ({ id, display_name, protocol: "openai_compatible", requires_credential: false, optimization_profile: "x" });
const profiles = [
  profile("claude_account", "Claude"), profile("codex", "Codex"), profile("gemini_account", "Gemini (account)"), profile("grok_account", "Grok (account)"),
  profile("gemini", "Gemini API key"), profile("grok", "Grok API key"), profile("claude", "Claude API key"), profile("kimi", "Kimi"),
];

describe("provider picker entries", () => {
  it("merges each vendor's sign-in and API key into one entry at the sign-in's place", () => {
    expect(providerPickerEntries(profiles, "kimi")).toEqual([
      { value: "claude_account", label: "Claude" }, { value: "codex", label: "Codex" }, { value: "gemini_account", label: "Gemini" },
      { value: "grok_account", label: "Grok" }, { value: "kimi", label: "Kimi" },
    ]);
  });

  it("uses the stored id as the chosen vendor's value", () => {
    expect(providerPickerEntries(profiles, "gemini").find((entry) => entry.label === "Gemini")?.value).toBe("gemini");
    expect(providerPickerEntries(profiles, "gemini_account").find((entry) => entry.label === "Gemini")?.value).toBe("gemini_account");
  });

  it("maps vendor and method to the stored provider id", () => {
    for (const vendor of PROVIDER_VENDORS) {
      expect(providerVendor(vendor.account, profiles)).toBe(vendor);
      expect(providerVendor(vendor.apiKey, profiles)).toBe(vendor);
      expect(providerMethod(vendor.account, vendor)).toBe("account");
      expect(providerMethod(vendor.apiKey, vendor)).toBe("apiKey");
    }
    expect(providerVendor("kimi", profiles)).toBeUndefined();
    expect(providerVendor("codex", profiles)).toBeUndefined();
  });

  it("keeps a lone route as its own entry when the other half is not offered", () => {
    const onlyKey = profiles.filter((candidate) => candidate.id !== "gemini_account");
    expect(providerVendor("gemini", onlyKey)).toBeUndefined();
    expect(providerPickerEntries(onlyKey, "gemini")).toContainEqual({ value: "gemini", label: "Gemini API key" });
  });
});
