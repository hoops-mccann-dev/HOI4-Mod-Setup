// Walks every screen of the real HOI4 Agentic Setup desktop app (CI build) and screenshots each state.
// Linux: run through run-linux.sh (Xvfb, never WSLg):   run-linux.sh walk.mjs [--only phase,phase]
// Windows (GitHub-hosted runner only): SCREEN_AUDIT_CANDIDATE_DIR=<artifact dir> node scripts/screen_audit/walk.mjs
// Phases: home, providers, signin, flow, manage, account, help, chat, import, errors
// Output: shots/NN-screen-state.png (+ -pN scroll segments, -960 small window), shots/states.jsonl, shots/walk-log.jsonl
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as h from "./helpers.mjs";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const want = (phase) => !only || only.includes(phase);
if (!only) { await rm(h.SHOTS, { recursive: true, force: true }); }
await mkdir(h.SHOTS, { recursive: true });
await rm(join(h.ROOT, "run", "opened.log"), { force: true });

let counter = 0;
const log = (entry) => appendFile(join(h.SHOTS, "walk-log.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
const nn = () => String(++counter).padStart(2, "0");
let s; let app;
const failed = [];

// One named state: run the actions, then capture. Errors are recorded and the walk goes on.
async function step(name, actions, opts = {}) {
  const id = `${nn()}-${name}${suffix}`;
  try {
    if (actions) await actions();
    const st = await h.snap(s, id, opts);
    await log({ id, ok: true, title: st.title, alerts: st.alerts.filter(Boolean) });
    console.log(`OK ${id} — ${st.title}`);
    return st;
  } catch (error) {
    console.log(`FAIL ${id}: ${error.message.slice(0, 300)}`);
    let alerts = []; try { alerts = (await h.state(s)).alerts.filter(Boolean); } catch { /* the app is gone */ }
    if (alerts.length) console.log(`  the page says: ${alerts.join(" | ").replace(/\s+/g, " ").slice(0, 500)}`);
    await log({ id, ok: false, error: error.message.slice(0, 1000), alerts });
    failed.push(id);
    try { await h.shot(s, `${id}-FAILED`); } catch { /* ignore */ }
    return null;
  }
}
const title = () => s.heading();
const at = (t, ms = 30_000) => s.waitUntil(async () => (t instanceof RegExp ? t.test(await title() ?? "") : (await title()) === t), ms, `screen ${t}`);
const has = (role, name) => s.has(role, name);
const click = (name) => h.clickBtn(s, name);
async function escape() { if (WINDOWS) await s.pressKey("Escape"); else h.xkey(app.display, "Escape"); await h.pause(400); }
// Whole screen: Linux = the Xvfb root window, Windows = the desktop (shows browsers, Explorer, native dialogs).
async function screenShot(name) { const file = join(h.SHOTS, `${String(counter).padStart(2, "0")}-${name}${suffix}-desktop.png`); if (WINDOWS) await win.desktopShot(file); else h.rootShot(`${String(counter).padStart(2, "0")}-${name}-desktop`, app.display); return file; }
async function opened() { return WINDOWS ? win.windowList() : h.openedLog(); }
// Close a dialog or panel only: the Ready screen's own "Close" button quits the app.
async function closeOverlay() {
  const button = await s.run("const scopes = [...document.querySelectorAll('[role=dialog], dialog[open], [aria-modal=true], .account-area, .cx-panel')].filter((el) => el.getClientRects().length); for (const scope of scopes) { const b = [...scope.querySelectorAll('button')].find((x) => /^(Close|Cancel|Done|Close chat)$/i.test((x.getAttribute('aria-label') || x.innerText).trim())); if (b) return b; } return null;");
  if (button) { await s.nativeClick(button); await h.pause(500); } else await escape();
}
async function relaunch(reason, { samePlanner = false } = {}) {
  await log({ event: "relaunch", reason: String(reason).slice(0, 300) });
  console.log(`relaunching the app: ${String(reason).slice(0, 120)}`);
  try { if (WINDOWS) await app.close(); else await s.close(); } catch { /* already gone */ }
  const planner = app.planner;
  if (!samePlanner) await planner?.close().catch(() => {});
  app = WINDOWS ? await win.launchApp("walk", { fresh: false }) : await h.launchApp("walk", { fresh: false });
  if (samePlanner) { await app.planner?.close().catch(() => {}); app.planner = planner; }
  s = app.s;
}
async function alive() { try { await s.heading(); } catch (error) { await relaunch(`session lost: ${error.message}`); } }
// Back until Home. Some screens have no way home (Ready), so restart the app there, as a user would have to.
async function home() {
  await closeOverlay().catch(() => {});
  for (let i = 0; i < 8 && (await title()) !== "Start a mod project"; i += 1) {
    const back = await s.run("return [...document.querySelectorAll('.footer-bar button, footer button')].find((b) => b.innerText.trim() === 'Back' && !b.disabled) ?? null;");
    if (!back) break;
    await s.nativeClick(back); await h.pause(900);
  }
  if ((await title()) !== "Start a mod project") { await log({ event: "no-way-home", from: await title() }); await relaunch(`no way back to Home from "${await title()}"`); }
}
async function phase(name, body) {
  if (!want(name)) return;
  console.log(`== phase ${name}`);
  try { await alive(); await body(); } catch (error) { failed.push(`phase ${name}`); console.log(`PHASE ${name} FAILED: ${error.message.slice(0, 300)}`); await log({ phase: name, ok: false, error: error.message.slice(0, 1000) }); }
}
async function ownAiOpen() {
  await s.run("const d = [...document.querySelectorAll('details')].find((el) => /Use my own AI|Hide/.test(el.querySelector('summary')?.innerText ?? '')); if (d && !d.open) d.querySelector('summary').click();");
  await h.pause(400);
}
// 1.0.0: three mode tiles (Free model, Your account, API key), and the provider list behind the last two.
async function chooseProvider(value) {
  const tile = value === "free" ? /^Free model/ : ["claude_account", "codex", "gemini_account", "grok_account"].includes(value) ? /^Your account/ : /^API key/;
  await click(tile); await h.pause(500);
  if (value !== "free") { await s.selectOption("AI provider", value); await h.pause(1200); }
}
// Presses Next until the wanted title, capturing nothing on the way.
async function nextUntil(t) { for (let i = 0; i < 5 && (await title()) !== t; i += 1) { await click("Next"); await h.pause(1200); } await at(t); }
async function connectLocal() {
  await chooseProvider("local");
  await s.fill("Model", "e2e-planner");
  await s.fill("Local model address", app.planner.endpoint);
  await s.click("button", /^(Connect|Check) Local model$/); await h.pause(1500);
}
// A promise the screen has to keep. It fails the step, so the run turns red and names it.
function must(ok, what) { if (!ok) throw new Error(`NOT TRUE: ${what}`); }
const buttonOff = (name) => s.run("const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === arguments[0]); return !b || b.disabled;", name);
async function mods(...parts) { return join(app.profile, "mods", ...parts); }

const WINDOWS = process.platform === "win32";
const win = WINDOWS ? await import("./launch_windows.mjs") : null;
const suffix = WINDOWS ? "-windows" : "";
app = WINDOWS ? await win.launchApp("walk", { fresh: !only }) : await h.launchApp("walk", { fresh: !only });
s = app.s;
await log({ event: "launched", display: app.display, binary: process.env.APP_BINARY });

try {
  // ---------------- Home ----------------
  await phase("home", async () => {
    await step("home", null, { small: true, large: true });
    await step("home-how-this-works-open", () => h.clickSummary(s, "How this works"), { keepScroll: true });
    await h.clickSummary(s, "How this works");
    await step("home-own-ai-open-free", () => ownAiOpen(), { keepScroll: true });
    await step("home-free-choose-another-model", () => h.openDetails(s, "Choose another free model"), { keepScroll: true });
    await step("home-import-selected", () => click(/^Import existing mod/), { keepScroll: true });
    await click(/^Create new mod/);
    await step("home-continue-in-corner", () => h.scrollTo(s, "bottom"), { keepScroll: true });
  });

  // ---------------- AI provider choices ----------------
  await phase("providers", async () => {
    const providers = [["claude_account", "Claude (account)"], ["codex", "Codex"], ["gemini_account", "Gemini (account)"], ["grok_account", "Grok (account)"],
      ["claude", "Claude API key"], ["kimi", "Kimi"], ["glm", "GLM"], ["deepseek", "DeepSeek"], ["gemini", "Gemini API key"], ["grok", "Grok API key"],
      ["openrouter", "OpenRouter"], ["local", "Local model"], ["custom", "Other provider"]];
    await step("provider-list-options", async () => { await chooseProvider("claude"); const opts = await s.run("return [...document.querySelector('select').options].map((o) => o.text);"); await log({ id: "provider-options", options: opts }); }, { keepScroll: true });
    for (const [value] of providers) {
      await step(`provider-${value.replace(/_/g, "-")}`, async () => { await chooseProvider(value); await s.run("document.querySelector('.setup-assistant')?.scrollIntoView({block:'start'});"); }, { keepScroll: true, small: ["codex", "claude"].includes(value) });
      if (await s.run("return [...document.querySelectorAll('summary')].some((el) => el.innerText.trim() === 'Advanced' && el.offsetParent);")) {
        await step(`provider-${value.replace(/_/g, "-")}-advanced-open`, async () => { await h.openDetails(s, "Advanced"); }, { keepScroll: true });
      }
    }
    // Offline error states (no real keys, nothing leaves the machine).
    await step("provider-local-wrong-address-error", async () => {
      await chooseProvider("local"); await s.fill("Model", "nothing-here"); await s.fill("Local model address", "http://127.0.0.1:9/v1");
      await s.click("button", /^(Connect|Check) Local model$/); await h.pause(4000);
    }, { keepScroll: true });
    await step("provider-custom-unreachable-error", async () => {
      await chooseProvider("custom"); await s.fill("Model", "fake-model");
      await s.fill("Provider address", "https://127.0.0.1:9/v1");
      const key = await s.run("return document.querySelector('input[type=password]');");
      if (key) await s.run("window.__e2e.setValue(arguments[0], 'not-a-real-key-000');", key);
      await s.click("button", /^Connect Other provider$/); await h.pause(5000);
    }, { keepScroll: true });
    await step("provider-claude-key-typed-masked", async () => {
      await chooseProvider("claude");
      const key = await s.run("return document.querySelector('input[type=password]');");
      if (key) await s.run("window.__e2e.setValue(arguments[0], 'sk-ant-not-a-real-key');", key);
    }, { keepScroll: true });
    await chooseProvider("free");
    await step("provider-free-selected", null, { keepScroll: true });
  });

  // ---------------- Account sign-ins (browser opening is logged, never performed) ----------------
  await phase("signin", async () => {
    await step("signin-codex-click-sign-in", async () => { await chooseProvider("codex"); await click("Sign in with ChatGPT"); await h.pause(6000); await screenShot("signin-codex"); await log({ id: "opened-after-codex", opened: await opened() }); }, { keepScroll: true });
    await step("signin-codex-device-code", async () => { if (await has("button", "Use device code")) await click("Use device code"); await h.pause(5000); }, { keepScroll: true });
    await step("signin-claude-account-install-hint", async () => { await chooseProvider("claude_account"); }, { keepScroll: true });
    await step("signin-gemini-click-sign-in", async () => { await chooseProvider("gemini_account"); await click("Sign in with Google"); await h.pause(20000); await screenShot("signin-gemini"); await log({ id: "opened-after-gemini", opened: await opened() }); }, { keepScroll: true });
    await step("signin-grok-click-sign-in", async () => { await chooseProvider("grok_account"); await click("Sign in with xAI"); await h.pause(15000); await screenShot("signin-grok"); await log({ id: "opened-after-grok", opened: await opened() }); }, { keepScroll: true });
    await step("signin-openrouter-click-sign-in", async () => { await chooseProvider("openrouter"); await click("Sign in with OpenRouter"); await h.pause(4000); await screenShot("signin-openrouter"); await log({ id: "opened-after-openrouter", opened: await opened() }); }, { keepScroll: true });
    await log({ id: "opened-after-signin", opened: await opened() });
    await closeOverlay().catch(() => {});
  });

  // ---------------- New mod flow ----------------
  await phase("flow", async () => {
    await home();
    await click(/^Create new mod/);
    await step("home-wrong-address-footer", async () => {
      await chooseProvider("custom"); await s.fill("Model", "e2e-planner"); await s.fill("Provider address", "http://127.0.0.1:9/v1"); await h.pause(1500);
      const foot = await s.run("return document.querySelector('.footer-bar')?.innerText ?? ''");
      must(await buttonOff("Continue"), "Continue stays off with a wrong address");
      must(!/Choose Continue to begin/.test(foot), `the footer does not offer a grey Continue: ${foot.replace(/\s+/g, " ")}`);
    }, { keepScroll: true });
    await step("home-local-model-nothing-answers", async () => {
      await chooseProvider("local"); await s.fill("Model", "e2e-planner"); await s.fill("Local model address", "http://127.0.0.1:9/v1/chat/completions");
      await s.click("button", /^(Connect|Check) Local model$/); await h.pause(5000);
      must(!/Local model is connected/.test(await s.text()), "nothing listens on the address, so the app does not say connected");
      must(await buttonOff("Continue"), "Continue stays off without a working assistant");
    }, { keepScroll: true });
    await connectLocal();
    await step("home-local-model-connected", null, { keepScroll: true });
    await step("describe-empty", async () => { await click("Continue"); await at("Describe the mod"); }, { small: true });
    await step("describe-starts-empty", async () => { must((await s.run("return [...document.querySelectorAll('.content-scroll input[type=text], .content-scroll input:not([type]), .content-scroll textarea')].slice(0, 2).map((e) => e.value).join('')")) === "", "a new mod starts with an empty name and description"); });
    await step("describe-name-only-next-state", async () => { await s.fill("Mod name", "Audit Mod"); });
    await step("describe-filled", async () => { await s.fill("Mod description", "An alternative-history mod focused on diplomacy in Europe."); });
    await step("describe-add-context-open", async () => { await h.openDetails(s, "Add context"); });
    await step("describe-analysis-preview-open", async () => { await h.openDetails(s, "Analysis input preview"); });
    await step("describe-expand-description", async () => { await click("Expand description"); await h.pause(6000); });
    // Planning with the loopback model
    await step("identity", async () => { await click("Next"); await at("Project identity", 120_000); await h.pause(2500); }, { small: true });
    await step("identity-edit-details-open", async () => { await h.clickSummary(s, "Edit details"); });
    await step("identity-folders-filled", async () => {
      await s.fill("Project folder", await mods("audit_mod"));
      await s.fill("Launcher descriptor path", await mods("audit_mod.mod"));
    });
    // Back, then forward again
    await step("nav-back-from-identity-to-describe", async () => { await click("Back"); await at("Describe the mod"); });
    await step("nav-forward-again-to-identity", async () => {
      const fwd = await s.run("return [...document.querySelectorAll('button')].filter((b) => /^(Next|Forward|Continue)/.test(b.innerText.trim())).map((b) => b.innerText.trim() + (b.disabled ? ' [disabled]' : ''));");
      await log({ id: "forward-controls-on-describe-after-back", fwd });
      await click("Next"); await at("Project identity", 120_000); await h.pause(1500);
      // Planning may have reset the folders.
      if (!(await s.run("return [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Next' && !b.disabled);"))) {
        await h.clickSummary(s, "Edit details").catch(() => {});
        await s.fill("Project folder", await mods("audit_mod")); await s.fill("Launcher descriptor path", await mods("audit_mod.mod"));
      }
    });
    await step("clients", async () => { await click("Next"); await at("Coding clients"); await h.pause(1500); }, { small: true });
    await step("clients-full-list", async () => {
      const names = await s.run("return [...document.querySelectorAll('.content-scroll input[type=checkbox]')].map((x) => (x.closest('label') ?? x.parentElement).innerText.trim().split('\\n')[0])");
      await log({ id: "clients-first-shown", names });
      must(names.some((n) => /^Claude Code/.test(n)) && names.some((n) => /^Codex/.test(n)), "Claude Code and Codex are on the first list");
      if (await has("button", /^Show \d+ more clients?$/)) { await click(/^Show \d+ more clients?$/); await h.pause(700); } else await log({ id: "clients-no-more-button" });
    }, { small: true });
    await step("clients-codex-ticked-use-anyway-prompt", async () => {
      const box = await s.element("checkbox", /^Codex\b/); await s.run("arguments[0].click();", box); await h.pause(800);
    }, { keepScroll: true });
    await step("clients-codex-kept", async () => { if (await has("button", "Use it anyway")) await click("Use it anyway"); await s.run("document.querySelector('select')?.scrollIntoView({block:'center'})"); }, { keepScroll: true });
    await step("clients-main-client-choice", async () => { if (await has("combobox", "Main client")) await s.selectOption("Main client", "codex"); });
    await step("clients-check-again", async () => { await click("Check again"); await h.pause(2500); });
    await step("clients-image-generation-section", async () => { await nextUntil("Image generation"); await s.run("document.querySelector('.environments-image-generation')?.scrollIntoView({block:'start'})"); }, { keepScroll: true, small: true });
    await step("clients-image-another-service-open", async () => { await h.openDetails(s, "Use another picture service"); }, { keepScroll: true });
    for (const [label, slug] of [["OpenAI Images API", "openai-api"], ["Google Gemini", "gemini"], ["ComfyUI (local server)", "comfyui"], ["OpenAI-compatible server", "openai-compatible"]]) {
      await step(`clients-image-${slug}`, async () => { await s.check("radio", label); await h.pause(700); await s.run("document.querySelector('.environments-image-generation')?.scrollIntoView({block:'start'})"); }, { keepScroll: true });
    }
    await s.check("radio", "ChatGPT sign-in").catch(() => {});
    await step("clients-image-generation-off", async () => { await s.check("checkbox", /^Let the AI make mod pictures/, false); await h.pause(500); await s.run("document.querySelector('.environments-image-generation')?.scrollIntoView({block:'start'})"); }, { keepScroll: true });
    await s.check("checkbox", /^Let the AI make mod pictures/, true).catch(() => {});

    await step("components", async () => { await nextUntil("Choose what to install"); await h.pause(1500); }, { small: true });
    await step("components-customize-parts-open", async () => { await h.openDetails(s, "Customize parts"); });
    await step("components-dependencies-open", async () => { await h.openDetails(s, "Dependencies and file list"); });
    await step("components-source-version-open", async () => { await h.openDetails(s, "Choose source version"); });
    await step("components-part-toggled-off", async () => {
      await h.openDetails(s, "Customize parts");
      const b = await s.run("return [...document.querySelectorAll('button[aria-pressed=true]')].find((x) => !x.disabled) ?? null;");
      if (b) { await s.run("arguments[0].scrollIntoView({block:'center'}); arguments[0].click();", b); await h.pause(600); await s.run("arguments[0].click();", b); }
    }, { keepScroll: true });

    await step("workflows", async () => { await click("Next"); await at("Optional workflows"); await h.pause(1000); }, { small: true });
    for (const [rx, slug] of [[/^3D models workflow/, "3d"], [/^Super Events workflow/, "super-events"], [/^ComfyUI portrait production/, "comfyui"]]) {
      await step(`workflows-${slug}-on`, async () => { const sw = await s.element("switch", rx); await s.run("arguments[0].scrollIntoView({block:'center'}); arguments[0].click();", sw); await h.pause(800); });
    }
    await step("workflows-live-tools-row", async () => { const sw = await s.element("switch", /^HOI4 Live Tools/); await s.run("arguments[0].scrollIntoView({block:'center'});", sw); }, { keepScroll: true, small: true });
    // Whatever comes between workflows and Git with the workflows on
    let guard = 0;
    await click("Next"); await h.pause(1500);
    while ((await title()) !== "Choose Git setup" && guard++ < 6) {
      const t = (await title()) ?? "untitled";
      await step(`after-workflows-${t.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, null, { small: guard === 1 });
      if (t === "Live testing" && await has("radio", /^None /)) await s.check("radio", /^None /);
      if (!(await s.run("return [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Next' && !b.disabled);"))) { await log({ id: `next-disabled-on-${t}` }); break; }
      await click("Next"); await h.pause(1500);
    }
    // Turn the workflows off again so the install stays small: go back to workflows.
    await step("nav-back-to-workflows-from-git", async () => { for (let i = 0; i < 6 && (await title()) !== "Optional workflows"; i += 1) await click("Back"); });
    for (const rx of [/^3D models workflow/, /^Super Events workflow/, /^ComfyUI portrait production/]) {
      const sw = await s.element("switch", rx); if ((await s.run("return arguments[0].getAttribute('aria-checked')", sw)) === "true") await s.run("arguments[0].click();", sw);
    }
    await step("nav-sidebar-after-back", async () => { await log({ id: "sidebar", rail: await s.run("return [...document.querySelectorAll('nav li, .rail li, .step-rail li, aside li')].map((li) => li.innerText.replace(/\\s+/g,' ') + ' ' + (li.className || ''))") }); }, { keepScroll: true });
    for (let i = 0; i < 6 && (await title()) !== "Choose Git setup"; i += 1) { if ((await title()) === "Live testing" && await has("radio", /^None /)) await s.check("radio", /^None /); await click("Next"); await h.pause(1200); }
    await step("git", async () => { await at("Choose Git setup"); }, { small: true });
    await step("git-branch-first-commit-open", async () => { await h.openDetails(s, "Branch and first commit"); });
    await step("git-push-existing-remote", async () => { await s.check("radio", /^Push to an existing remote/); await h.pause(500); });
    await step("git-create-public-github", async () => { await s.check("radio", /^Create a public GitHub repository/); await h.pause(500); });
    await step("git-skip", async () => { await s.check("radio", /^Skip Git setup/); await h.pause(500); });
    await s.check("radio", /^Initialize a Git repository/); await s.check("radio", /^Keep this project local/);

    await step("review-preparing", async () => { await click("Next"); await at("Review changes"); await h.pause(1500); });
    await step("review", async () => { await s.waitUntil(() => s.isEnabled("button", "Start installation"), 15 * 60_000, "reviewed plan"); await h.pause(1000); }, { small: true });
    await step("review-files-open", async () => { await s.run("document.querySelectorAll('.content-scroll details').forEach((d) => { d.open = true; });"); });
    await step("review-back-then-forward", async () => { await click("Back"); await h.pause(1000); await log({ id: "after-review-back", title: await title() }); await click("Next"); await at("Review changes"); await s.waitUntil(() => s.isEnabled("button", "Start installation"), 15 * 60_000, "reviewed plan again"); });
    // Install with progress captures
    await click("Start installation");
    let lastKey = ""; let shots = 0;
    for (let i = 0; i < 200; i += 1) {
      const t = await title();
      const progress = await s.run("return (document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') ?? '') + '|' + (document.querySelector('.content-scroll')?.innerText.split('\\n').slice(0,6).join(' ') ?? '')");
      const key = `${t}|${progress.slice(0, 60)}`;
      if (key !== lastKey && shots < 6 && /Install/.test(t ?? "")) { await step(`install-progress-${++shots}`, null, { keepScroll: true, small: shots === 1 }); lastKey = key; }
      if (await s.run("return [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Continue' && !b.disabled);")) { await step("install-finished-needs-a-click", async () => must(false, "the install goes on to Ready without a click"), { small: true }); await click("Continue"); }
      if (/Setup complete|Setup finished|Checking your setup|Project ready/.test(t ?? "")) break;
      await h.pause(2500);
    }
    await step("ready-checking", null, { keepScroll: true });
    await step("ready", async () => { await s.waitUntil(async () => !/Checking readiness|Checking your setup/.test(await s.text()), 5 * 60_000, "readiness"); await h.pause(1000); must((await title()) === "Setup complete", `a new setup ends on "Setup complete", not on "${await title()}"`); }, { small: true });
    await step("ready-client-button", async () => {
      const labels = await s.run("return [...document.querySelectorAll('.content-scroll button.primary, .content-scroll a.primary')].map((b) => b.innerText.trim())");
      if (/was not found on this computer/.test(await s.text())) must(!labels.some((l) => /^Open in/.test(l)), "Open in is not the main button when the client is missing");
    }, { keepScroll: true });
    await step("ready-details-open", async () => { await s.run("document.querySelectorAll('.content-scroll details').forEach((d) => { d.open = true; });"); });
    await step("ready-open-in-client-click", async () => { const b = await s.run("return [...document.querySelectorAll('button')].find((x) => /^Open in/.test(x.innerText.trim())) ?? null;"); if (b) { await s.run("arguments[0].scrollIntoView({block:'center'}); arguments[0].click();", b); await h.pause(3000); await screenShot("ready-open-in-client"); } }, { keepScroll: true });
    await step("ready-copy-mod-folder", async () => { if (await has("button", "Copy mod folder")) await click("Copy mod folder"); await h.pause(500); }, { keepScroll: true });
  });

  // ---------------- Manage installation ----------------
  await phase("manage", async () => {
    if (!(await has("button", "Manage installation"))) { await log({ id: "manage-skipped", reason: "no Ready screen in this run" }); return; }
    await step("manage-overview", async () => { await click("Manage installation"); await at("Update and repair"); await h.pause(1000); }, { small: true });
    await step("manage-installed-parts-open", async () => { await h.openDetails(s, "Installed parts"); });
    await step("manage-what-is-sent-open", async () => { await h.openDetails(s, "What is sent"); });
    await step("manage-show-what-was-sent", async () => { await click("Show what was sent"); await h.pause(1000); }, { keepScroll: true });
    await closeOverlay().catch(() => {});
    await step("manage-add-remove-parts", async () => { await click(/^Add or remove parts/); await at("Change parts"); await h.pause(1000); }, { small: true });
    await step("manage-add-remove-picture-service-open", async () => { await h.openDetails(s, "Use another picture service"); });
    await click("Back"); await at("Update and repair");
    await step("manage-update-everything", async () => { await click(/^Update everything/); await h.pause(3000); }, { small: true });
    const reviewOpen = async () => /^Review the update|up to date/.test(await title() ?? "");
    await step("manage-update-first-click", async () => { await click("Review changes"); await s.waitUntil(async () => (await reviewOpen()) || await has("button", /^Run .* reanalysis$/), 3 * 60_000, "project scan or review"); });
    if (!(await reviewOpen())) {
      await step("manage-update-suggestions", async () => { await click(/^Run .* reanalysis$/); await s.waitUntil(() => has("button", /^Confirm .* suggestions$/), 3 * 60_000, "suggestions"); }, { small: true });
      // A review nobody confirmed must not break Repair.
      await step("manage-repair-after-unconfirmed-update", async () => {
        await click("Back"); await at("Update and repair"); await click(/^Repair installation/);
        await s.waitUntil(async () => /^Review the repair/.test(await title() ?? "") || /could not be prepared|unavailable/.test(await s.text()), 5 * 60_000, "repair review or an error");
        must(/^Review the repair/.test(await title() ?? ""), "Repair opens its review after an unconfirmed update review");
      });
      if (/^Review the repair/.test(await title() ?? "")) { await click("Back"); await at("Update and repair").catch(() => {}); }
      const toggleCursor = async () => { await click(/^Add or remove parts/); await at("Change parts"); const box = await s.element("checkbox", /^Cursor/); await s.run("arguments[0].click();", box); await h.pause(700); };
      await step("manage-parts-after-unconfirmed-update", async () => {
        await toggleCursor(); await click("Review changes");
        await s.waitUntil(async () => /^Review the/.test(await title() ?? "") || /could not be prepared|unavailable/.test(await s.text()), 5 * 60_000, "parts review or an error");
        must(/^Review the/.test(await title() ?? ""), "Change parts opens its review after an unconfirmed update review");
      }, { small: true });
      await step("manage-parts-undone", async () => {
        for (let i = 0; i < 3 && (await title()) !== "Update and repair"; i += 1) { await click("Back"); await h.pause(1500); }
        await at("Update and repair"); await toggleCursor(); await click("Back"); await at("Update and repair");
      });
      await step("manage-update-confirmed", async () => {
        await click(/^Update everything/); await h.pause(1500);
        // A look at Repair voids the older suggestions, so the update may start with a new scan.
        if (await has("button", "Scan the project")) { await click("Scan the project"); await s.waitUntil(() => has("button", /^Run .* reanalysis$/), 3 * 60_000, "new scan"); }
        if (await has("button", /^Run .* reanalysis$/)) { await click(/^Run .* reanalysis$/); }
        await s.waitUntil(() => has("button", /^Confirm .* suggestions$/), 3 * 60_000, "suggestions");
        await click(/^Confirm .* suggestions$/); await h.pause(2000);
      }, { keepScroll: true });
    }
    const reviewOrError = async (what) => { if (!(await reviewOpen())) { await click("Review changes"); await h.pause(3000); } await s.waitUntil(async () => (await reviewOpen()) || /could not be prepared|is unavailable/.test(await s.text()), 10 * 60_000, "update review or an error"); must(await reviewOpen(), what); };
    // Repair and Change parts read the project again. Suggestions from before that must not be offered and then refused.
    await step("manage-update-review-after-repair-detour", () => reviewOrError("the update review opens after a look at Repair and Change parts"), { small: true });
    if (!(await reviewOpen()) && await has("button", "Run again")) {
      await step("manage-update-run-again", async () => { await click("Run again"); await h.pause(2000); await s.waitUntil(async () => !/Review in progress/.test(await s.text()) && await has("button", /^Confirm .* suggestions$/), 3 * 60_000, "suggestions"); await click(/^Confirm .* suggestions$/); await h.pause(2000); }, { keepScroll: true });
      await step("manage-update-review", () => reviewOrError("the update review opens after Run again"), { small: true });
    }
    await step("manage-update-review-back", async () => { if (/^Review the update/.test(await title() ?? "")) { await click("Back"); await at(/^(Update your setup|Update and repair)$/); } });
    await step("manage-update-back", async () => { if ((await title()) !== "Update and repair") await click("Back"); await h.pause(1500); });
    if ((await title()) !== "Update and repair") await at("Update and repair", 30_000).catch(() => {});
    // Repair: remove one installed skill file, then restore it through the UI.
    const { readdir, rm: rmf } = await import("node:fs/promises");
    const skills = join(await mods("audit_mod"), ".agents", "skills");
    try { const first = (await readdir(skills))[0]; await rmf(join(skills, first, "SKILL.md"), { force: true }); await log({ id: "repair-removed", file: `${first}/SKILL.md` }); } catch (e) { await log({ id: "repair-remove-failed", error: e.message }); }
    await step("manage-repair-back-while-preparing", async () => {
      await click(/^Repair installation/); await h.pause(300);
      if (await has("button", "Back") && (await title()) === "Update and repair") { await s.run("const b = [...document.querySelectorAll('.footer-bar button')].find((x) => x.innerText.trim() === 'Back'); if (b && !b.disabled) b.click();"); }
      const start = await title(); await h.pause(25_000); const end = await title();
      await log({ id: "back-while-preparing", start, end });
      must(start === "Update and repair" || start === end, `the app stays where Back led: ${start}, then ${end}`);
      if (/^Review the repair/.test(end ?? "")) await click("Back");
      await h.pause(1000);
      if (await has("button", "Manage installation")) await click("Manage installation");
      await at("Update and repair");
    });
    await step("manage-repair-review", async () => { await click(/^Repair installation/); await h.pause(3000); await s.waitUntil(async () => /^Review the repair|up to date/.test(await title() ?? ""), 10 * 60_000, "repair review"); }, { small: true });
    await step("manage-repair-review-back", async () => { if (/^Review the repair/.test(await title() ?? "")) { await click("Back"); await at("Update and repair"); await click(/^Repair installation/); await at(/^Review the repair/, 10 * 60_000); } });
    await step("manage-repair-result", async () => {
      const b = await s.run("return [...document.querySelectorAll('.footer-bar button')].find((x) => /^(Repair|Start|Apply|Install|Update)/.test(x.innerText.trim()) && !x.disabled) ?? null;");
      if (b) await s.run("arguments[0].click();", b);
      await s.waitUntil(async () => /complete|Updated|up to date/i.test(await title() ?? ""), 10 * 60_000, "repair result");
      await s.waitUntil(async () => !/Checking readiness|Checking…/.test(await s.text()), 5 * 60_000, "the check after the repair");
    }, { small: true });
    await step("manage-after-result-back", async () => { if (await has("button", "Back to overview")) await click("Back to overview"); else if (await has("button", "Back")) await click("Back"); await h.pause(1000); });
    if ((await title()) !== "Update and repair" && await has("button", "Manage installation")) { await click("Manage installation"); await at("Update and repair").catch(() => {}); }
    await step("manage-remove-components", async () => { await click(/^Remove components/); await at("Review the removal", 5 * 60_000); }, { small: true });
    await step("manage-remove-components-back", async () => { await click("Back"); await at("Update and repair"); });
    await step("manage-recover-when-nothing-to-recover", async () => { await click(/^Recover interrupted setup/); await h.pause(2000); });
    // Manage from Home after a restart: the way a returning user gets there.
    // It starts with the free model. The mod was set up with the local one, whose server still runs at the same address.
    await relaunch("a returning user opens the app again", { samePlanner: true });
    await step("manage-home-picker", async () => { await click("Manage an existing project"); await h.pause(1000); });
    await step("manage-home-scan", async () => { await s.fill("Project folder", await mods("audit_mod")); await h.pause(400); await click("Next"); await h.pause(5000); });
    await step("manage-home-findings", async () => { await click("Next"); await h.pause(3000); }, { small: true });
    await step("manage-home-overview", async () => { if (await has("button", "Repair or add workflows")) await click("Repair or add workflows"); await h.pause(2000); });
    const toOverview = async () => { if (await has("button", "Back to overview")) { await click("Back to overview"); await h.pause(1500); } for (let i = 0; i < 4 && (await title()) !== "Update and repair" && await has("button", "Back"); i += 1) { await click("Back"); await h.pause(1500); } };
    const apply = async (name, button) => {
      if (!(await has("button", button))) { await log({ id: `${name}-nothing-to-apply`, title: await title() }); return; }
      await step(name, async () => {
        await click(button);
        await s.waitUntil(async () => /complete|Updated|up to date|could not|failed/i.test(await title() ?? ""), 10 * 60_000, "result page");
        await s.waitUntil(async () => !/Checking readiness|Checking…/.test(await s.text()), 5 * 60_000, "the check after it");
        must(/complete|Updated|up to date/i.test(await title() ?? ""), `it ends well, not on "${await title()}"`);
      }, { small: true });
    };
    // A whole update of a mod opened from disk: the app has to ask the assistant the mod was set up with.
    const wholeUpdate = async (name, assistant) => {
      await step(`${name}-update-start`, async () => {
        await at("Update and repair"); await click(/^Update everything/); await h.pause(2000); await click("Review changes");
        await s.waitUntil(async () => (await reviewOpen()) || await has("button", /^Run .* reanalysis$/), 3 * 60_000, "project scan or review");
        must((await reviewOpen()) || await has("button", new RegExp(`^Run ${assistant} reanalysis$`)), `the update asks ${assistant}`);
      }, { small: true });
      if (!(await reviewOpen())) {
        await step(`${name}-update-suggestions`, async () => { await click(/^Run .* reanalysis$/); await s.waitUntil(() => has("button", /^Confirm .* suggestions$/), 5 * 60_000, "suggestions"); }, { small: true });
        await step(`${name}-update-confirmed`, async () => { await click(/^Confirm .* suggestions$/); await h.pause(2000); }, { keepScroll: true });
      }
      await step(`${name}-update-review`, async () => { if (!(await reviewOpen())) { await click("Review changes"); await h.pause(3000); } await s.waitUntil(async () => (await reviewOpen()) || /could not be prepared|is unavailable/.test(await s.text()), 10 * 60_000, "update review or an error"); must(await reviewOpen(), "the update review opens"); }, { small: true });
      await apply(`${name}-update-result`, "Apply update");
      await toOverview();
    };
    await wholeUpdate("reopened", "Local model");
    // A mod set up with the free model by 1.0.0 holds the address the free assistant had then. The address of today is the control.
    const { readFile: readLock, writeFile: writeLock, readdir: listSkills, rm: removeSkill } = await import("node:fs/promises");
    const lockFile = join(await mods("audit_mod"), ".hoi4-mod-setup", "install.lock.json");
    const free = { provider: "free", model: "nvidia/nemotron-3.5-super-vl:free", reasoning_effort: "high", optimization_profile: "Free setup analysis" };
    const setFreeLock = async (address) => {
      const lock = JSON.parse(await readLock(lockFile, "utf8"));
      await log({ id: "lock-before", provider: lock.ai_provider, endpoint: lock.ai_endpoint });
      Object.assign(lock, { ai_provider: free.provider, ai_model: free.model, ai_reasoning_effort: free.reasoning_effort, ai_optimization_profile: free.optimization_profile, ai_endpoint: address });
      Object.assign(lock.codex_analysis, free, { auth_mode: "shared_free" });
      await writeLock(lockFile, JSON.stringify(lock, null, 2) + "\n");
    };
    const OLD = "https://free-assistant.example.workers.dev/v1/chat/completions";
    const repairReview = async () => {
      await at("Update and repair"); await click(/^Repair installation/);
      await s.waitUntil(async () => /^Review the repair|up to date/.test(await title() ?? "") || /unavailable|could not/.test(await s.text()), 5 * 60_000, "repair review or an error");
      must(/^Review the repair|up to date/.test(await title() ?? ""), "the repair review opens");
    };
    await step("free-of-today-repair-review", async () => { await setFreeLock("https://assistant.hoi4factory.app/v1/chat/completions"); await repairReview(); });
    await toOverview();
    await step("free-of-1-0-0-repair-review", async () => {
      await setFreeLock(OLD);
      const folder = join(await mods("audit_mod"), ".agents", "skills"); await removeSkill(join(folder, (await listSkills(folder))[0], "SKILL.md"), { force: true });
      await repairReview();
    });
    await apply("free-of-1-0-0-repair-result", "Apply repair"); await toOverview();
    await setFreeLock(OLD);
    await wholeUpdate("free-of-1-0-0", "Free model");
    // The removal below runs with the address of 1.0.0 too.
    await setFreeLock(OLD);
    await step("manage-remove-review", async () => {
      await click(/^Remove components/); await h.pause(2500);
      const b = await s.run("return [...document.querySelectorAll('.footer-bar button')].find((x) => /^(Review|Next|Continue)/.test(x.innerText.trim()) && !x.disabled) ?? null;");
      if (b && !/^Review the removal/.test(await title() ?? "")) { await h.shot(s, `${String(counter).padStart(2, "0")}-manage-remove-start${suffix}`); await s.run("arguments[0].click();", b); }
      await s.waitUntil(async () => /^(Review the removal|Resolve file conflicts)/.test(await title() ?? ""), 5 * 60_000, "removal review");
    }, { small: true });
    await step("disabled-red-button-is-grey", async () => {
      const colour = await s.run("const b = document.querySelector('.footer-bar .button.primary.danger'); if (!b) return 'no red button'; const was = b.disabled; b.style.transition = 'none'; b.disabled = true; const c = getComputedStyle(b).backgroundImage + ' ' + getComputedStyle(b).backgroundColor; b.disabled = was; return c;");
      await log({ id: "disabled-red-button", colour }); must(colour === "no red button" || /^none/.test(colour), `a disabled red button is grey, not ${colour}`);
    }, { keepScroll: true });
    // After an update Setup asks about files it wrote itself. The removal must still end well when each one is kept.
    if ((await title()) === "Resolve file conflicts") {
      await step("manage-remove-conflicts-answered", async () => {
        const asked = [];
        for (let i = 0; i < 20; i += 1) {
          const name = await s.run("return (document.body.innerText.match(/Choose what to do with (\\S+)\\. /) || [])[1] ?? null;");
          const keep = await s.run("return [...document.querySelectorAll('main button, main label, main [role=radio]')].find((x) => /^Keep current/.test(x.innerText.trim())) ?? null;");
          const next = await s.run("return [...document.querySelectorAll('.footer-bar .button.primary')].find((x) => !x.disabled) ?? null;");
          if (next || !keep) break;
          asked.push(name); await s.run("arguments[0].click();", keep); await h.pause(2500);
        }
        await log({ id: "removal-asked-about", asked });
        const next = await s.run("return [...document.querySelectorAll('.footer-bar .button.primary')].find((x) => !x.disabled) ?? null;");
        must(next, "every question can be answered"); await s.run("arguments[0].click();", next);
        await s.waitUntil(async () => /^Review the removal|removed/i.test(await title() ?? ""), 5 * 60_000, "removal review after the answers");
      }, { small: true });
    }
    await step("manage-remove-result", async () => {
      const b = await s.run("return [...document.querySelectorAll('.footer-bar button')].find((x) => /^Remove/.test(x.innerText.trim()) && !x.disabled) ?? null;");
      if (b) await s.run("arguments[0].click();", b);
      await s.waitUntil(async () => /removed/i.test(await title() ?? ""), 5 * 60_000, "removal result");
      must(!/files? you changed/.test(await s.text()), "nobody changed a file, so none is called changed");
    }, { small: true });
    if (/removed/i.test(await title() ?? "")) return;
    await step("manage-home-overview-back", async () => { await click("Back"); await h.pause(1500); });
    await step("manage-home-overview-back-again", async () => { if (await has("button", "Back")) await click("Back"); await h.pause(1500); await log({ id: "ready-controls", controls: (await h.state(s)).controls }); });
  });

  await phase("account", async () => {
    await home().catch(() => {});
    await step("account-signed-out", async () => { await click("Account"); await h.pause(1500); }, { small: true });
    await step("account-unnamed-buttons", async () => { await log({ id: "account-buttons", html: await s.run("return [...document.querySelectorAll('[role=dialog] button, .account-area button')].filter((b) => !b.innerText.trim() && !b.getAttribute('aria-label')).map((b) => b.outerHTML.slice(0, 200))") }); }, { keepScroll: true });
    await step("account-advanced-settings-open", async () => { await click("Server settings"); await h.pause(700); await h.shot(s, `${String(counter).padStart(2, "0")}-account-server-settings${suffix}`); if (await has("button", "Back to sign in")) await click("Back to sign in"); }, { keepScroll: true });
    await step("account-sign-in-empty-submit", async () => { await click("Sign in"); await h.pause(1200); }, { keepScroll: true });
    await step("account-sign-in-server-unreachable", async () => {
      await click("Server settings"); await s.fill("Server address", "http://127.0.0.1:9"); await click("Save address"); if (await has("button", "Back to sign in")) await click("Back to sign in");
      const email = await s.run("return document.querySelector('input[type=email]');"); if (email) await s.run("window.__e2e.setValue(arguments[0], 'nobody@example.invalid');", email);
      const pw = await s.run("return document.querySelector('input[type=password]');"); if (pw) await s.run("window.__e2e.setValue(arguments[0], 'placeholder-not-a-password');", pw);
      await click("Sign in"); await h.pause(4000);
    }, { keepScroll: true });
    await step("account-forgot-password", async () => { await click("Forgot your password?"); await h.pause(1000); }, { keepScroll: true });
    await step("account-create-account", async () => { if (await has("button", "Back")) await click("Back").catch(() => {}); if (await has("button", "Create an account")) await click("Create an account"); await h.pause(1000); }, { keepScroll: true, small: true });
    await closeOverlay().catch(() => {});
    await step("account-after-close", null, { keepScroll: true });
  });

  // ---------------- Settings ----------------
  await phase("settings", async () => {
    await home().catch(() => {});
    await click("Settings"); await h.pause(1000);
    for (const label of ["Account", "Setup assistant", "Image generation", "Coding clients", "New mods", "Privacy", "Updates", "Advanced", "About"]) {
      await step(`settings-${label.toLowerCase().replace(/ /g, "-")}`, async () => {
        const b = await s.run("return [...document.querySelectorAll('[class*=settings] li button')].find((x) => x.innerText.trim() === arguments[0]) ?? null;", label);
        if (!b) throw new Error("no settings section " + label);
        await s.nativeClick(b); await h.pause(800);
      }, { small: true });
    }
    await escape();
    await step("settings-after-escape", null, { keepScroll: true });
  });

  // ---------------- Help ----------------
  await phase("help", async () => {
    await step("help-page", async () => { await click("Help"); await h.pause(1500); }, { small: true });
    await step("help-all-disclosures-open", async () => { await s.run("document.querySelectorAll('details').forEach((d) => { d.open = true; });"); });
    await closeOverlay().catch(() => {});
    if (await has("button", "Back")) await click("Back").catch(() => {});
  });

  // ---------------- ChaosX chat ----------------
  await phase("chat", async () => {
    await home().catch(() => {});
    await step("chat-bubble-open", async () => { await click("Chat with ChaosX Bot"); await h.pause(6000); }, { keepScroll: true, small: true });
    await step("chat-bubble-state", async () => { await log({ id: "chat-state", state: await s.run("return document.querySelector('.cx-root')?.getAttribute('data-state') ?? null"), text: await s.run("return document.querySelector('.cx-root')?.innerText?.slice(0, 600) ?? null") }); }, { keepScroll: true });
    await closeOverlay().catch(() => {});
  });

  // ---------------- Import existing mod ----------------
  await phase("import", async () => {
    const fixture = await mods("fixture_mod");
    await mkdir(join(fixture, "common", "national_focus"), { recursive: true }); await mkdir(join(fixture, "events"), { recursive: true }); await mkdir(join(fixture, "localisation", "english"), { recursive: true });
    await writeFile(join(fixture, "descriptor.mod"), 'version="1.0"\ntags={\n\t"Alternative History"\n}\nname="Fixture Mod"\nsupported_version="1.16.*"\n');
    await writeFile(join(fixture, "events", "fixture_events.txt"), "add_namespace = fixture\ncountry_event = { id = fixture.1 is_triggered_only = yes option = { name = fixture.1.a } }\n");
    await writeFile(join(fixture, "localisation", "english", "fixture_l_english.yml"), "\uFEFFl_english:\n fixture.1.a:0 \"OK\"\n");
    await writeFile(join(fixture, "common", "national_focus", "fixture.txt"), "focus_tree = { id = fixture_tree }\n");
    const empty = await mods("not_a_mod"); await mkdir(empty, { recursive: true });

    await home().catch(() => {});
    await click(/^Import existing mod/);
    await connectLocal().catch(() => {});
    await step("import-choose-folder", async () => { await click("Continue"); await h.pause(1500); }, { small: true });
    await step("import-browse-native-dialog", async () => { await click("Browse project folder"); await h.pause(2500); await screenShot("import-browse-native-dialog"); await escape(); await h.pause(800); }, { keepScroll: true });
    await step("import-not-a-mod-scan", async () => { await s.fill("Project folder", empty); await h.pause(500); await click("Next"); await h.pause(5000); });
    await step("import-not-a-mod-back", async () => { await click("Back"); await h.pause(1000); });
    await step("import-fixture-scan", async () => { await s.fill("Project folder", fixture); await h.pause(500); await click("Next"); await h.pause(8000); }, { small: true });
    for (let i = 0; i < 4; i += 1) {
      const before = await title();
      const nextOk = await s.run("return [...document.querySelectorAll('.footer-bar button, button')].some((b) => /^(Next|Continue|Confirm|Review with)/.test(b.innerText.trim()) && !b.disabled);");
      if (!nextOk) { await log({ id: `import-stuck-on-${before}` }); break; }
      await step(`import-next-${i + 1}`, async () => { const b = await s.run("return [...document.querySelectorAll('.footer-bar button, button')].find((b) => /^(Next|Continue|Confirm|Review with)/.test(b.innerText.trim()) && !b.disabled);"); await s.run("arguments[0].click();", b); await h.pause(8000); });
      if ((await title()) === "Coding environments") break;
    }
  });

  // ---------------- Other error states ----------------
  await phase("errors", async () => {
    await home().catch(() => {});
    await step("error-manage-not-set-up-folder", async () => { await click("Manage an existing project"); await h.pause(1000); if (await s.run("return !!window.__e2e.byLabel('Project folder')[0]")) { await s.fill("Project folder", await mods("not_a_mod")); await click("Next").catch(() => {}); await h.pause(3000); } });
    await home().catch(() => {});
    await step("error-free-model-planning", async () => {
      await click(/^Create new mod/); await chooseProvider("free"); await click("Continue"); await at("Describe the mod");
      await s.fill("Mod name", "Free Path Mod"); await s.fill("Mod description", "A short test of the free planning path.");
      await click("Next"); await h.pause(45_000);
    });
  });
} finally {
  const finalOpened = await opened().catch(() => []);
  await log({ event: "done", opened: finalOpened });
  await writeFile(join(h.SHOTS, `opened${suffix}.txt`), finalOpened.join("\n") + "\n");
  if (WINDOWS) await app.close().catch(() => {}); else await s.close().catch(() => {});
  await app.planner.close().catch(() => {});
}
// A step that could not be walked is not covered, so the run must not look green.
if (failed.length) { console.error(`NOT WALKED (${failed.length}): ${failed.join(", ")}`); process.exitCode = 1; }
console.log("walk finished");
