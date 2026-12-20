import type { AiProviderId, AiProviderProfile } from "./types";

/**
 * Vendors offered both through an account sign-in and through an API key.
 * The provider picker lists each of them once; a method choice under the
 * picker decides which of the two stored provider ids is used, so saved
 * state, account defaults and the desktop bridge keep the existing ids.
 */
export type ProviderVendor = { label: string; account: AiProviderId; apiKey: AiProviderId };

export const PROVIDER_VENDORS: readonly ProviderVendor[] = [
  { label: "Claude", account: "claude_account", apiKey: "claude" },
  { label: "Gemini", account: "gemini_account", apiKey: "gemini" },
  { label: "Grok", account: "grok_account", apiKey: "grok" },
];

export type ProviderMethod = "account" | "apiKey";

/** The vendor whose sign-in and API key are both offered by these profiles. */
export function providerVendor(provider: AiProviderId | undefined, profiles: AiProviderProfile[]): ProviderVendor | undefined {
  const vendor = PROVIDER_VENDORS.find((candidate) => candidate.account === provider || candidate.apiKey === provider);
  if (!vendor) return undefined;
  const ids = new Set(profiles.map((profile) => profile.id));
  return ids.has(vendor.account) && ids.has(vendor.apiKey) ? vendor : undefined;
}

export function providerMethod(provider: AiProviderId, vendor: ProviderVendor): ProviderMethod {
  return provider === vendor.apiKey ? "apiKey" : "account";
}

export type ProviderPickerEntry = { value: AiProviderId; label: string };

/**
 * One picker entry per vendor. A merged vendor takes the place of its first
 * profile; its value is the selected id when the vendor is chosen, otherwise
 * the sign-in id, so choosing the vendor starts on its sign-in.
 */
export function providerPickerEntries(profiles: AiProviderProfile[], selected: AiProviderId | undefined): ProviderPickerEntry[] {
  const entries: ProviderPickerEntry[] = [];
  const merged = new Set<ProviderVendor>();
  for (const profile of profiles) {
    const vendor = providerVendor(profile.id, profiles);
    if (!vendor) {
      entries.push({ value: profile.id, label: profile.display_name });
      continue;
    }
    if (merged.has(vendor)) continue;
    merged.add(vendor);
    const chosen = selected === vendor.account || selected === vendor.apiKey;
    entries.push({ value: chosen && selected ? selected : vendor.account, label: vendor.label });
  }
  return entries;
}
