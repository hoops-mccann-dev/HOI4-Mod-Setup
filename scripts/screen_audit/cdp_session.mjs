// A Playwright (CDP) session that offers the same calls as linux_webdriver.mjs's WebDriverSession, so the
// screen-audit walk drives the Windows WebView2 app with the same code as the Linux WebKitGTK app.
// Scripts run as string expressions through CDP (no eval inside the page, so the app CSP is not an issue).
import { writeFile } from "node:fs/promises";
import { PRELUDE } from "../linux_webdriver.mjs";

const KEY = "element-6066-11e4-a52e-4f735466cecf";
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const serialise = (name) => (name instanceof RegExp ? { source: name.source, flags: name.flags } : name ?? null);

export class CdpSession {
  constructor(page) { this.page = page; this.defaultTimeout = 10_000; }

  async run(script, ...args) {
    const expression = `(() => {
      ${PRELUDE}
      window.__refs = window.__refs || [];
      const KEY = ${JSON.stringify(KEY)};
      const de = (a) => (a && typeof a === 'object' && !Array.isArray(a) && a[KEY] !== undefined) ? window.__refs[a[KEY]] : Array.isArray(a) ? a.map(de) : a;
      const ser = (v) => (v instanceof Element) ? { [KEY]: window.__refs.push(v) - 1 } : Array.isArray(v) ? v.map(ser) : v;
      const args = ${JSON.stringify(args)}.map(de);
      const result = (function () { ${script} }).apply(null, args);
      return ser(result === undefined ? null : result);
    })()`;
    return this.page.evaluate(expression);
  }

  async waitUntil(check, milliseconds, label) {
    const deadline = Date.now() + milliseconds;
    let last;
    while (Date.now() < deadline) {
      try { const value = await check(); if (value) return value; last = undefined; } catch (error) { last = error; }
      await pause(500);
    }
    throw new Error(`Timed out: ${label}${last ? ` (${String(last.message).slice(0, 300)})` : ""}`);
  }

  heading() { return this.run("return document.querySelector('#screen-title')?.innerText ?? null;"); }
  text() { return this.run("return document.body.innerText;"); }
  alerts() { return this.run("return [...document.querySelectorAll('[role=alert]')].map((el) => el.innerText);"); }
  async screenshot(path) { try { await writeFile(path, await this.page.screenshot()); return true; } catch { return false; } }
  async resize(width, height) { await this.page.setViewportSize({ width, height }); }
  // WebDriver-style calls the helpers use.
  async call(method, path, body) {
    if (path === "/window/rect") return this.resize(body.width, body.height);
    if (path === "/screenshot") return (await this.page.screenshot()).toString("base64");
    throw new Error(`CdpSession does not emulate ${method} ${path}`);
  }

  async element(role, name, { scope, timeout = this.defaultTimeout } = {}) {
    return this.waitUntil(() => this.run("return window.__e2e.find(arguments[0], arguments[1], arguments[2])[0] ?? null;", role, serialise(name), scope ?? null), timeout, `${role} "${name?.source ?? name}"`);
  }
  async has(role, name, scope) { return (await this.run("return window.__e2e.find(arguments[0], arguments[1], arguments[2]).length;", role, serialise(name), scope ?? null)) > 0; }
  async isEnabled(role, name) { return this.run("const el = window.__e2e.find(arguments[0], arguments[1])[0]; return !!el && !el.disabled && el.getAttribute('aria-disabled') !== 'true';", role, serialise(name)); }
  async click(role, name, options) {
    const element = await this.element(role, name, options);
    await this.waitUntil(() => this.run("const el = arguments[0]; el.scrollIntoView({block: 'center'}); return !el.disabled;", element), options?.timeout ?? this.defaultTimeout, `${role} "${name?.source ?? name}" enabled`);
    await this.nativeClick(element);
  }
  async check(role, name, checked = true, options) {
    const element = await this.element(role, name, options);
    const state = () => this.run("return arguments[0].checked === true || arguments[0].getAttribute('aria-checked') === 'true';", element);
    if ((await state()) !== checked) await this.run("arguments[0].click();", element);
    if ((await state()) !== checked) throw new Error(`${role} "${name?.source ?? name}" did not become ${checked ? "checked" : "unchecked"}`);
  }
  async isChecked(role, name, options) { const element = await this.element(role, name, options); return this.run("return arguments[0].checked === true || arguments[0].getAttribute('aria-checked') === 'true';", element); }
  async fill(label, value) {
    const element = await this.waitUntil(() => this.run("return window.__e2e.byLabel(arguments[0])[0] ?? null;", label), this.defaultTimeout, `field "${label}"`);
    await this.run("arguments[0].scrollIntoView({block: 'center'}); window.__e2e.setValue(arguments[0], arguments[1]);", element, value);
  }
  async selectOption(label, wanted) {
    const element = await this.waitUntil(() => this.run("return window.__e2e.find('combobox', arguments[0])[0] ?? null;", label), this.defaultTimeout, `combobox "${label}"`);
    await this.run("window.__e2e.choose(arguments[0], arguments[1]);", element, wanted);
  }
  async clickText(text) {
    const element = await this.waitUntil(() => this.run("return window.__e2e.byText(arguments[0])[0] ?? null;", text), this.defaultTimeout, `text "${text}"`);
    await this.nativeClick(element);
  }
  // A real mouse click at the element's centre, or a DOM click when it is not on screen.
  async nativeClick(element) {
    const box = await this.run("const r = arguments[0].getBoundingClientRect(); return r.width && r.height ? [r.left + r.width / 2, r.top + r.height / 2] : null;", element);
    const topmost = box && await this.run("const el = document.elementFromPoint(arguments[1], arguments[2]); return !!el && (el === arguments[0] || arguments[0].contains(el));", element, box[0], box[1]);
    if (topmost) await this.page.mouse.click(box[0], box[1]); else await this.run("arguments[0].click();", element);
  }
  async pressKey(key) { await this.page.keyboard.press(key); }
  async close() { /* the launcher owns the process */ }
}
