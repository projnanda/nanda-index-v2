import { expect, it } from "vitest";
import { GET, POST } from "./route";

const context = (kind: string, path: string[]) => ({ params: Promise.resolve({ kind, path }) });

it("does not build example URLs from the request's Host header", async () => {
  const request = new Request("http://localhost:3000/api/resolve-examples/catalog/index", {
    headers: { host: "evil.example:3000" },
  });
  const response = await GET(request, context("catalog", ["index"]));
  const body = (await response.json()) as { entry: { url: string } };
  expect(JSON.stringify(body)).not.toContain("evil.example");
  expect(JSON.stringify(body)).not.toContain(":3000");
  expect(body.entry.url).toBe("/api/resolve-examples/catalog/registry");
});

it("links the card to its same-origin runtime", async () => {
  const response = await GET(new Request("http://localhost/api/resolve-examples/smb/card"), context("smb", ["card"]));
  expect(((await response.json()) as { url: string }).url).toBe("/api/resolve-examples/smb/runtime");
});

it("returns 404 for unknown example resources", async () => {
  const response = await GET(new Request("http://localhost/x"), context("other", ["index"]));
  expect(response.status).toBe(404);
});

const rpc = (body: unknown) => new Request("http://localhost/api/resolve-examples/smb/runtime", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const messageSend = (text: string) => ({
  jsonrpc: "2.0", id: "req-7", method: "message/send",
  params: { message: { kind: "message", messageId: "m1", role: "user", parts: [{ kind: "text", text }] } },
});

it("answers A2A message/send at the url its card advertises, without echoing the task text", async () => {
  const response = await POST(rpc(messageSend("my secret plan")), context("smb", ["runtime"]));
  expect(response.status).toBe(200);
  const body = await response.json() as { jsonrpc: string; id: unknown; result: { kind: string; status: { state: string }; metadata: { demonstration: boolean } } };
  expect(body).toMatchObject({ jsonrpc: "2.0", id: "req-7" });
  expect(body.result).toMatchObject({ kind: "task", status: { state: "completed" }, metadata: { demonstration: true } });
  expect(JSON.stringify(body)).not.toContain("my secret plan");
});

it.each([
  ["another method", { ...messageSend("x"), method: "tasks/send" }, -32601],
  ["a request without the jsonrpc marker", { id: "req-7", method: "message/send" }, -32600],
  ["a body that is not an object", ["message/send"], -32600],
])("answers %s with a JSON-RPC error", async (_label, body, code) => {
  const response = await POST(rpc(body), context("smb", ["runtime"]));
  expect(((await response.json()) as { error: { code: number } }).error.code).toBe(code);
});

it("answers unparseable JSON with a JSON-RPC parse error", async () => {
  const request = new Request("http://localhost/x", { method: "POST", body: "{not json" });
  const body = await (await POST(request, context("smb", ["runtime"]))).json() as { id: unknown; error: { code: number } };
  expect(body).toMatchObject({ id: null, error: { code: -32700 } });
});

it("no longer serves the non-standard /run path", async () => {
  const response = await POST(rpc(messageSend("x")), context("smb", ["runtime", "run"]));
  expect(response.status).toBe(404);
});
