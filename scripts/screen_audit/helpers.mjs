import { mkdir, writeFile, rm, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
// Works from the scratch harness (harness/ next to repo/) and from the repository (scripts/screen_audit/).
const HERE = import.meta.dirname;
const IN_REPO = existsSync(resolve(HERE, "..", "linux_webdriver.mjs"));
export const SCRIPTS = process.env.SCREEN_AUDIT_SCRIPTS ?? (IN_REPO ? resolve(HERE, "..") : resolve(HERE, "..", "repo", "scripts"));
export const ROOT = process.env.SCREEN_AUDIT_ROOT ?? (IN_REPO ? resolve(HERE, "..", "..", "test-results", "screen-audit") : resolve(HERE, ".."));
export const SHOTS = process.env.SCREEN_AUDIT_SHOTS || join(ROOT, "shots");
const script = (name) => import(pathToFileURL(join(SCRIPTS, name)).href);
const pause = (ms) => new Promise((d) => setTimeout(d, ms));
export { pause };
export async function size(s, width, height) {
  // Outer window size; the webview gets the rest. No WM under Xvfb, so outer == inner.
  await s.call("POST", "/window/rect", { width, height, x: 0, y: 0 });
  await pause(500);
  const inner = await s.run("return [window.innerWidth, window.innerHeight];");
  return inner;
}
export async function shot(s, name, { full = false } = {}) {
  await mkdir(SHOTS, { recursive: true });
  // scrollIntoView can scroll the page shell itself; put it back so the window looks as a user sees it.
  const shifted = await s.run("const els = [document.scrollingElement, document.documentElement, document.body, document.querySelector('#root'), document.querySelector('#root > *')].filter(Boolean); const moved = els.filter((e) => e.scrollTop || e.scrollLeft).map((e) => e.tagName + '#' + e.id + '.' + e.className + ':' + e.scrollTop); els.forEach((e) => { e.scrollTop = 0; e.scrollLeft = 0; }); return moved;").catch(() => []);
  if (shifted?.length) console.log(`  (shell was scrolled: ${shifted.join(', ')})`);
  await pause(400);
  const file = join(SHOTS, `${name}.png`);
  const ok = await s.screenshot(file);
  console.log(ok ? `shot ${name}` : `SHOT FAILED ${name}`);
  return file;
}
export async function state(s) {
  return s.run(`
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const title = document.querySelector('#screen-title')?.innerText ?? null;
    const controls = ['button','radio','checkbox','switch','combobox','textbox'].flatMap((role) => window.__e2e.find(role).filter(vis).map((el) => role + ': ' + window.__e2e.nameOf(el).slice(0, 90) + (el.disabled ? ' [disabled]' : '')));
    const summaries = [...document.querySelectorAll('summary')].filter(vis).map((el) => 'summary: ' + el.innerText.slice(0,80) + (el.parentElement.open ? ' [open]' : ''));
    const links = [...document.querySelectorAll('a')].filter(vis).map((a) => 'link: ' + a.innerText.trim().slice(0,60) + ' -> ' + (a.getAttribute('href')||'').slice(0,80));
    return { title, w: innerWidth, h: innerHeight, controls, summaries, links, alerts: [...document.querySelectorAll('[role=alert]')].map((el) => el.innerText.slice(0,300)) };`);
}
export async function clickBtn(s, name, opts) { await s.click("button", name, opts); await pause(600); }
export async function clickSel(s, selector) {
  const ok = await s.run("const el = document.querySelector(arguments[0]); if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true;", selector);
  await pause(500); return ok;
}

import { appendFile } from "node:fs/promises";
// Which element scrolls the screen content.
const SCROLLER = `(() => { const vis = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const c = [...document.querySelectorAll('body *')].filter((e) => ['auto','scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 4 && vis(e) && !e.closest('.cx-panel'));
  c.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth);
  return c[0] ?? document.querySelector('.content-scroll') ?? document.scrollingElement; })()`;
export async function scrollTo(s, where) {
  return s.run(`const el = ${SCROLLER}; el.scrollTop = arguments[0] === 'top' ? 0 : arguments[0] === 'bottom' ? el.scrollHeight : el.scrollTop + arguments[0]; return [el.scrollTop, el.scrollHeight, el.clientHeight];`, where);
}
// One screenshot per viewport-height segment, so long screens are captured whole.
export async function segments(s, name, max = 6) {
  let [top, height, client] = await scrollTo(s, "top");
  await shot(s, name);
  const files = [name];
  for (let i = 2; i <= max && top + client < height - 4; i += 1) {
    [top, height, client] = await scrollTo(s, client - 60);
    await shot(s, `${name}-p${i}`); files.push(`${name}-p${i}`);
  }
  await scrollTo(s, "top");
  return files;
}
export async function snap(s, name, { small = false, keepScroll = false, large = false } = {}) {
  await size(s, 1280, 820);
  const st = await state(s);
  const files = keepScroll ? [await shot(s, name) && name] : await segments(s, name);
  if (small) { await size(s, 960, 640); files.push(...(keepScroll ? [await shot(s, name + "-960") && name + "-960"] : await segments(s, `${name}-960`))); await size(s, 1280, 820); }
  if (large) { await size(s, 1920, 1000); files.push(await shot(s, name + "-1920") && name + "-1920"); await size(s, 1280, 820); }
  await appendFile(join(SHOTS, "states.jsonl"), JSON.stringify({ name, files, ...st, text: (await s.text()).slice(0, 4000) }) + "\n");
  return st;
}
export async function openDetails(s, summaryText) {
  return s.run(`const d = [...document.querySelectorAll('details')].find((el) => el.querySelector('summary')?.innerText.trim().startsWith(arguments[0])); if (!d) return false; d.open = true; d.scrollIntoView({block:'center'}); return true;`, summaryText);
}
export async function clickSummary(s, summaryText) {
  const el = await s.run(`return [...document.querySelectorAll('summary')].find((el) => el.innerText.trim().startsWith(arguments[0])) ?? null;`, summaryText);
  if (!el) return false; await s.nativeClick(el); await pause(500); return true;
}
export async function title(s) { return s.heading(); }

// Start the real app under WebKitWebDriver with a throwaway profile. Every URL/folder it opens goes to a logger.
export async function launchApp(profileName, { fresh = true } = {}) {
  const { WebDriverSession } = await script("linux_webdriver.mjs");
  const { startPlannerFixture } = await script("released_e2e_support.mjs");
  if (process.env.WAYLAND_DISPLAY || !process.env.DISPLAY || process.env.DISPLAY === ":0") throw new Error(`refusing: DISPLAY=${process.env.DISPLAY} WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY}`);
  const profile = join(ROOT, "run", "profiles", profileName);
  if (fresh) await rm(profile, { recursive: true, force: true });
  for (const part of ["home", "config", "data", "cache", "state", "mods"]) await mkdir(join(profile, part), { recursive: true });
  const types = ["x-scheme-handler/http", "x-scheme-handler/https", "x-scheme-handler/mailto", "inode/directory", "text/plain", "text/html", "text/markdown", "application/pdf", "application/json", "application/octet-stream"];
  await mkdir(join(profile, "data", "applications"), { recursive: true });
  // The app passes only a short allow-list of variables to what it starts, so the log path is baked into the shim.
  const logger = join(ROOT, "run", "open-logger.sh");
  await mkdir(join(ROOT, "run"), { recursive: true });
  await writeFile(logger, `#!/bin/sh\n# Logs every URL or path the app asks to open instead of opening it.\necho "$(date -u +%FT%TZ) $*" >> '${join(ROOT, "run", "opened.log")}'\nexit 0\n`, { mode: 0o755 });
  await writeFile(join(profile, "data", "applications", "harness-open-logger.desktop"), `[Desktop Entry]\nType=Application\nName=Harness open logger\nExec=${logger} %u\nMimeType=${types.join(";")};\nNoDisplay=true\n`);
  await writeFile(join(profile, "config", "mimeapps.list"), `[Default Applications]\n${types.map((t) => `${t}=harness-open-logger.desktop`).join("\n")}\n`);
  const planner = await startPlannerFixture({ malformedFirst: false, projectName: "Audit Mod" });
  const keep = ["PATH", "DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "LANG", "WEBKIT_DISABLE_DMABUF_RENDERER", "GDK_BACKEND", "LIBGL_ALWAYS_SOFTWARE", "NO_AT_BRIDGE"];
  const env = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  Object.assign(env, { HOME: join(profile, "home"), XDG_CONFIG_HOME: join(profile, "config"), XDG_DATA_HOME: join(profile, "data"),
    XDG_CACHE_HOME: join(profile, "cache"), XDG_STATE_HOME: join(profile, "state"), TMPDIR: join(profile, "home"),
    HOI4_MOD_SETUP_E2E: "1", TAURI_WEBVIEW_AUTOMATION: "true" });
  const s = await WebDriverSession.start({ driverPath: process.env.WEBKIT_DRIVER, binary: process.env.APP_BINARY, env, cwd: profile });
  await s.waitUntil(async () => Boolean(await s.heading()), 90_000, "first screen");
  s.defaultTimeout = 10_000;
  return { s, planner, profile, display: process.env.DISPLAY };
}
// Whole X screen (shows native dialogs the webview screenshot cannot see).
export function rootShot(name, display) {
  const file = join(SHOTS, `${name}.png`);
  execFileSync("import", ["-display", display, "-window", "root", file]);
  console.log(`root shot ${name}`); return file;
}
export function xkey(display, key) { try { execFileSync("xdotool", ["key", key], { env: { ...process.env, DISPLAY: display } }); } catch (e) { console.log("xdotool failed", e.message); } }
export async function openedLog() { try { return (await readFile(join(ROOT, "run", "opened.log"), "utf8")).trim().split("\n"); } catch { return []; } }
export async function mainText(s) { return s.run("return (document.querySelector('[role=dialog]:not([hidden])') ?? document.querySelector('.content-scroll') ?? document.body).innerText"); }
