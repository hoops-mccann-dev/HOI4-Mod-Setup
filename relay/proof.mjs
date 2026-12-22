import fs from "node:fs";
import { compactMessages, compactSchema, expandAnswer, parseObject, readAnalysisRequest } from "./compact.mjs";
const { CLOUDFLARE_API_TOKEN: T, CLOUDFLARE_ACCOUNT_ID: A, OPENROUTER_API_KEY: K } = process.env;
const plan = JSON.parse(fs.readFileSync("relay/proof-plan.json", "utf8"));
const bodies = JSON.parse(fs.readFileSync("relay/proof-bodies.json", "utf8"));
const hide = (s) => String(s).replaceAll(A, "ACCOUNT").replaceAll(T, "TOKEN").replaceAll(K, "KEY");
const cf = `https://api.cloudflare.com/client/v4/accounts/${A}`;
const get = async (url, key) => { const r = await fetch(url, { headers: { authorization: `Bearer ${key}` } }); return [r.status, hide(await r.text())]; };
{
  const [s, t] = await get("https://openrouter.ai/api/v1/key", K); let j = {}; try { j = JSON.parse(t).data; } catch {}
  console.log("OPENROUTER", s, JSON.stringify({ free_tier: j.is_free_tier, daily: j.free_model_daily_requests, usage: j.usage, limit: j.limit }));
  for (const path of ["/subscriptions", "/workers/account-settings", "/ai/models/search?per_page=1"]) { const [c, b] = await get(cf + path, T); console.log("CLOUDFLARE", path, c, b.replace(/\s+/g, " ").slice(0, 400)); }
}
let neurons = 0;
let turnAt = 0;
const turn = async () => { const now = Date.now(); turnAt = Math.max(now, turnAt + 3300); await new Promise((r) => setTimeout(r, turnAt - now)); };
async function run(v, i, round) {
  if (v.on === "or") await turn();
  const body = bodies[i], request = readAnalysisRequest(body);
  const messages = v.full ? body.messages : compactMessages(request);
  if (v.schemaInPrompt) messages[0].content += "\nThe JSON object matches this schema: " + JSON.stringify(compactSchema(request));
  const format = v.full ? body.response_format : { type: "json_schema", json_schema: { name: "mod_setup", strict: true, schema: compactSchema(request) } };
  const send = { model: v.model, messages, max_tokens: v.max ?? 4096, ...(v.noformat ? {} : { response_format: v.object ? { type: "json_object" } : format }), ...v.extra };
  const url = v.on === "cf" ? "http://127.0.0.1:8787/" : "https://openrouter.ai/api/v1/chat/completions";
  const t = Date.now(); const out = { variant: v.name, idea: i, round };
  try {
    const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${v.on === "cf" ? T : K}`, "content-type": "application/json" }, body: JSON.stringify(send), signal: AbortSignal.timeout(v.wait ?? 90000) });
    const raw = hide(await r.text()); out.seconds = +((Date.now() - t) / 1000).toFixed(1); out.status = r.status;
    let j = {}; try { j = JSON.parse(raw); } catch {}
    j = j.result ?? j; if (j.response !== undefined && !j.choices) j = { ...j, choices: [{ message: { content: j.response } }] }; const m = j.choices?.[0]?.message; out.finish = j.choices?.[0]?.finish_reason; out.tokens_in = j.usage?.prompt_tokens; out.tokens_out = j.usage?.completion_tokens; out.thinking = j.usage?.completion_tokens_details?.reasoning_tokens ?? (m?.reasoning_content ?? m?.reasoning ?? "").length + "c";
    if (typeof j.usage?.neurons === "number") neurons += j.usage.neurons; out.usage = j.usage;
    if (!r.ok || !m) out.error = raw.slice(0, 400);
    else if (v.full) out.content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    else { const e = expandAnswer(typeof m.content === "string" ? parseObject(m.content) : m.content, request); out.problem = e.problem; out.content = e.answer ? JSON.stringify(e.answer) : String(m.content).slice(0, 600); }
  } catch (e) { out.seconds = +((Date.now() - t) / 1000).toFixed(1); out.error = e.name; }
  console.log("ROW " + JSON.stringify(out));
}
await Promise.all(plan.variants.flatMap((v) => (v.ideas ?? plan.ideas).map(async (i) => { for (let round = 1; round <= (v.rounds ?? plan.rounds); round++) await run(v, i, round); })));
console.log("NEURONS", neurons);
