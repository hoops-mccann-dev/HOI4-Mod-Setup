// Proof branch only: read-only figures of the live relay. Prints counts, never addresses, texts or keys.
const { CLOUDFLARE_API_TOKEN: T, CLOUDFLARE_ACCOUNT_ID: A, OPENROUTER_API_KEY: K } = process.env;
const hide = (s) => String(s).replaceAll(A, "ACCOUNT").replaceAll(T, "TOKEN").replaceAll(K, "KEY");
const get = async (url, key, body) => { try { const r = await fetch(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body) }); return [r.status, hide(await r.text())]; } catch (e) { return [0, e.name]; } };
const day = new Date().toISOString().slice(0, 10), from = `${day}T00:00:00Z`, late = `${day}T15:30:00Z`, now = new Date().toISOString().slice(0, 19) + "Z";
const graph = async (name, query) => { const [s, t] = await get("https://api.cloudflare.com/client/v4/graphql", T, { query }); console.log("FIG", name, s, t.replace(/\s+/g, " ").slice(0, 6000)); };
const account = (inner) => `{viewer{accounts(filter:{accountTag:"${A}"}){${inner}}}}`;
await Promise.all([
  graph("neurons", account(`aiInferenceAdaptiveGroups(limit:200,filter:{datetime_geq:"${from}",datetime_leq:"${now}"}){count sum{totalNeurons} dimensions{modelId datetimeHour}}`)),
  graph("calls", account(`workersInvocationsAdaptive(limit:200,filter:{scriptName:"hoi4-mod-setup-free",datetime_geq:"${from}",datetime_leq:"${now}"}){sum{requests errors subrequests} dimensions{status datetimeHour}}`)),
  (async () => { const [s, t] = await get("https://openrouter.ai/api/v1/key", K); const d = s === 200 ? JSON.parse(t).data : {}; console.log("FIG openrouter", s, JSON.stringify({ daily: d.free_model_daily_requests, usage: d.usage, limit: d.limit })); })(),
  (async () => {
    const [s, t] = await get("https://api.cloudflare.com/client/v4/zones?name=hoi4factory.app", T); let id; try { id = JSON.parse(t).result?.[0]?.id; } catch {}
    console.log("FIG zone", s, id ? "found" : t.slice(0, 200));
    if (id) for (const [n, a] of [["day", from], ["late", late]]) await graph("answers-" + n, `{viewer{zones(filter:{zoneTag:"${id}"}){httpRequestsAdaptiveGroups(limit:200,filter:{datetime_geq:"${a}",datetime_leq:"${now}",clientRequestHTTPHost:"assistant.hoi4factory.app"}){count dimensions{edgeResponseStatus clientRequestHTTPMethodName}}}}}`);
  })(),
]);
