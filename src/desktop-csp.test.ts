// The desktop app's Content Security Policy (src-tauri/tauri.conf.json). The webview
// sends account, sync and ChaosX Bot chat requests with its own fetch, so a
// connect-src without the account server blocks every one of them before it leaves
// the app (the chat then says "The conversation did not load"). The policy must
// name the account server and nothing beyond the reviewed hosts.

import { describe, expect, it } from "vitest";
import tauriConfig from "../src-tauri/tauri.conf.json";
import { DEFAULT_SERVER_URL, DESKTOP_ACCOUNT_ORIGINS, desktopCanReach } from "./accounts/config";

const csp: string = (tauriConfig as { app: { security: { csp: string } } }).app.security.csp;
const directives = new Map(csp.split(";").map((part) => part.trim().split(/\s+/)).filter(([name]) => name).map(([name, ...values]) => [name, values]));

/** Every host connect-src may name: the app itself, Tauri's IPC, the dev server, and the account server. */
const REVIEWED_CONNECT = new Set(["'self'", "ipc:", "http://ipc.localhost", "http://localhost:1420", ...DESKTOP_ACCOUNT_ORIGINS]);

describe("desktop Content Security Policy", () => {
  it("lets the webview reach the public account server", () => {
    expect(DESKTOP_ACCOUNT_ORIGINS).toContain(new URL(DEFAULT_SERVER_URL).origin);
    for (const origin of DESKTOP_ACCOUNT_ORIGINS) expect(directives.get("connect-src")).toContain(origin);
  });

  it("names no host in connect-src beyond the reviewed list, and no wildcard or bare scheme", () => {
    const connect = directives.get("connect-src") ?? [];
    expect(connect.filter((source) => !REVIEWED_CONNECT.has(source))).toEqual([]);
    expect(connect.some((source) => source.includes("*") || source === "https:" || source === "http:")).toBe(false);
  });

  it("shows profile pictures, which are object URLs of the fetched picture", () => {
    expect(directives.get("img-src")).toEqual(expect.arrayContaining(["'self'", "data:", "blob:"]));
    expect(directives.get("img-src")?.some((source) => source.startsWith("http"))).toBe(false);
  });

  it("keeps everything else to the app itself", () => {
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(directives.has("script-src")).toBe(false);
  });

  it("refuses a server address the policy does not allow", () => {
    expect(desktopCanReach("https://api.hoi4factory.app")).toBe(true);
    expect(desktopCanReach("https://api.hoi4factory.app/api/v1")).toBe(true);
    expect(desktopCanReach("https://accounts.example.test")).toBe(false);
    expect(desktopCanReach("http://api.hoi4factory.app")).toBe(false);
    expect(desktopCanReach("not an address")).toBe(false);
  });
});
