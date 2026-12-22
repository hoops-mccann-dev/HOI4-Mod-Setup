// Counts the live answers by method and status. Reads wrangler's tail, prints nothing else of an event.
let text = ""; const n = {}; let events = 0;
process.stdin.on("data", (d) => { text += d; const re = /"response":\s*\{\s*"status":\s*(\d+)/g; let m, end = 0; while ((m = re.exec(text))) { n[m[1]] = (n[m[1]] ?? 0) + 1; end = re.lastIndex; } events += (text.slice(0, end).match(/"method":\s*"(POST|OPTIONS|GET)"/g) ?? []).map((x) => { const k = x.match(/"(\w+)"$/)[1]; n[k] = (n[k] ?? 0) + 1; }).length; text = text.slice(end); });
process.stdin.on("end", () => console.log("TAIL", JSON.stringify(n)));
