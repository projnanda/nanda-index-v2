import assert from "node:assert/strict";
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3000").origin;
async function json(url, init) {
  const target = new URL(url, origin);
  assert.equal(target.origin, origin, "Example must remain on its controlled origin");
  const response = await fetch(target, { ...init, redirect: "error", signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, `${target.pathname} returned ${response.status}`);
  return response.json();
}
for (const kind of ["catalog", "smb", "personal"]) {
  const resolved = await json(`/api/resolve-examples/${kind}/index`);
  assert.equal(resolved.entry.extensions["org.projectnanda"].demonstration, true);
  const direct = resolved.entry.type === "application/a2a-agent-card+json";
  const source = await json(direct ? resolved.entry.url : `${resolved.entry.url}/agents/${encodeURIComponent(resolved.identifier)}`);
  const card = direct ? source : await json(source.url);
  assert.equal(typeof card.name, "string");
  assert.ok(Array.isArray(card.skills));
  const request = { jsonrpc: "2.0", id: `ci-${kind}`, method: "message/send",
    params: { message: { kind: "message", messageId: `ci-${kind}`, role: "user", parts: [{ kind: "text", text: "CI example check" }] } } };
  const reply = await json(card.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
  assert.equal(reply.jsonrpc, "2.0");
  assert.equal(reply.id, request.id);
  assert.equal(reply.result.metadata.demonstration, true);
  console.log(`${kind}: index, source, card and demonstration runtime passed`);
}
