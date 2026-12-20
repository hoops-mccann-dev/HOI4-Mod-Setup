// Windows launcher for the screen audit: installs the CI-built NSIS candidate silently into a temp folder, starts it
// with WebView2 remote debugging, and attaches Playwright over CDP. Runs only on a disposable GitHub-hosted runner.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import { cleanAppEnvironment, requireHostedWindows, startPlannerFixture } from "../released_e2e_support.mjs";
import { configureHostedWebView } from "../released_e2e_windows.mjs";
import { resolveNativeSystemExecutable, resolveSystemPowerShellPath } from "../windows_installer_registry.mjs";
import { CdpSession } from "./cdp_session.mjs";

const exec = promisify(execFile);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}
async function findInstaller(dir) {
  const nsis = join(dir, "packages", "nsis");
  const name = (await readdir(nsis)).find((file) => /\.exe$/i.test(file));
  if (!name) throw new Error(`no NSIS installer in ${nsis}`);
  return join(nsis, name);
}

let installedExe;
export async function launchApp(profileName, { fresh = true, root } = {}) {
  requireHostedWindows();
  const work = join(process.env.RUNNER_TEMP, "screen-audit");
  const profile = join(work, "profiles", profileName);
  if (fresh) await rm(profile, { recursive: true, force: true });
  for (const part of ["home", "config", "data", "temp", "mods", "webview"]) await mkdir(join(profile, part), { recursive: true });
  if (!installedExe) {
    const installer = await findInstaller(process.env.SCREEN_AUDIT_CANDIDATE_DIR);
    const installRoot = join(work, "installed");
    await exec(installer, ["/S", `/D=${installRoot}`], { windowsHide: true, timeout: 180_000 });
    installedExe = join(installRoot, "hoi4-mod-setup.exe");
    if (!existsSync(installedExe)) throw new Error("the installer did not create hoi4-mod-setup.exe");
  }
  const planner = await startPlannerFixture({ malformedFirst: false, projectName: "Audit Mod" });
  const port = await freePort();
  const env = cleanAppEnvironment(profile, port, join(profile, "webview"));
  const clearPolicy = await configureHostedWebView(env);
  const app = spawn(installedExe, [], { cwd: profile, env, stdio: "ignore" });
  const deadline = Date.now() + 90_000;
  for (;;) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* starting */ }
    if (app.exitCode !== null) throw new Error("the app exited before WebView2 was ready");
    if (Date.now() > deadline) throw new Error("WebView2 CDP did not come up");
    await pause(500);
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let page;
  for (let i = 0; i < 60 && !page; i += 1) { page = browser.contexts().flatMap((c) => c.pages()).find((p) => /^https?:\/\/tauri\.localhost\/?/.test(p.url())); if (!page) await pause(500); }
  if (!page) throw new Error("no tauri.localhost page");
  const s = new CdpSession(page);
  await s.waitUntil(async () => Boolean(await s.heading()), 90_000, "first screen");
  const close = async () => {
    await browser.close().catch(() => {});
    if (app.exitCode === null) await exec(resolveNativeSystemExecutable("taskkill.exe"), ["/PID", String(app.pid), "/T", "/F"], { windowsHide: true }).catch(() => {});
    await clearPolicy().catch(() => {});
  };
  s.close = close;
  return { s, planner, profile, display: null, close };
}

// The whole Windows desktop (shows a browser, Explorer or a native dialog the app opened).
export async function desktopShot(file) {
  const script = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save($env:SHOT_FILE,[System.Drawing.Imaging.ImageFormat]::Png)`;
  await exec(resolveSystemPowerShellPath(), ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, SHOT_FILE: file }, windowsHide: true, timeout: 30_000 });
}
// Window titles and image names of every process with a visible window (a browser or Explorer the app opened).
export async function windowList() {
  const { stdout } = await exec(resolveSystemPowerShellPath(), ["-NoProfile", "-NonInteractive", "-Command", "Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.ProcessName + ' | ' + $_.MainWindowTitle }"], { windowsHide: true, timeout: 30_000 });
  return stdout.trim().split(/\r?\n/).filter(Boolean);
}
