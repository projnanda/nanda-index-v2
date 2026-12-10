import { describe, expect, it } from "vitest";
import { A2A_AGENT_CARD, A2aResponseError, jsonRpcEndpoint, messageSendRequest, readMessageSendResponse } from "./a2a";

describe("messageSendRequest", () => {
  it("builds a JSON-RPC 2.0 message/send with a kind-tagged text part", () => {
    const request = messageSendRequest("what time is it?", "req-1", "msg-1");
    expect(request).toEqual({
      jsonrpc: "2.0",
      id: "req-1",
      method: "message/send",
      params: {
        message: { kind: "message", messageId: "msg-1", role: "user", parts: [{ kind: "text", text: "what time is it?" }] },
      },
    });
  });

  it("generates distinct request and message ids when none are given", () => {
    const a = messageSendRequest("x");
    const b = messageSendRequest("x");
    expect(typeof a.id).toBe("string");
    expect(a.id).not.toBe(b.id);
    expect(a.params.message.messageId).not.toBe(b.params.message.messageId);
  });

  it("names the A2A agent card media type the index uses", () => {
    expect(A2A_AGENT_CARD).toBe("application/a2a-agent-card+json");
  });
});

describe("readMessageSendResponse", () => {
  it("returns the result of a response that answers this request", () => {
    const result = { kind: "task", id: "t1", status: { state: "completed" } };
    expect(readMessageSendResponse({ jsonrpc: "2.0", id: "req-1", result }, "req-1")).toEqual(result);
  });

  it("reports a JSON-RPC error with its code and message", () => {
    const answer = { jsonrpc: "2.0", id: "req-1", error: { code: -32601, message: "Method not found" } };
    expect(() => readMessageSendResponse(answer, "req-1")).toThrow(new A2aResponseError("JSON-RPC error -32601: Method not found"));
  });

  it("accepts an error answered with a null id, which JSON-RPC uses when the request could not be read", () => {
    const answer = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
    expect(() => readMessageSendResponse(answer, "req-1")).toThrow("JSON-RPC error -32700: Parse error");
  });

  it("caps an agent-supplied error message", () => {
    const answer = { jsonrpc: "2.0", id: "req-1", error: { code: 1, message: "x".repeat(5000) } };
    let thrown: unknown;
    try { readMessageSendResponse(answer, "req-1"); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(A2aResponseError);
    expect((thrown as Error).message.length).toBeLessThan(400);
  });

  it.each([
    ["a non-object", "ok"],
    ["an array", [1]],
    ["a response without the jsonrpc marker", { id: "req-1", result: {} }],
    ["the pre-#58 ad hoc /run reply", { demonstration: true, message: "done" }],
    ["a response with neither result nor error", { jsonrpc: "2.0", id: "req-1" }],
    ["an error that is not an object", { jsonrpc: "2.0", id: "req-1", error: "boom" }],
  ])("refuses %s as not a JSON-RPC 2.0 response", (_label, answer) => {
    expect(() => readMessageSendResponse(answer, "req-1")).toThrow(A2aResponseError);
  });

  it("refuses a result that answers a different request", () => {
    expect(() => readMessageSendResponse({ jsonrpc: "2.0", id: "other", result: {} }, "req-1"))
      .toThrow(/does not match/);
  });
});

describe("jsonRpcEndpoint", () => {
  it("uses a legacy card's url, whose transport defaults to JSON-RPC", () => {
    expect(jsonRpcEndpoint({ url: "https://agent.example/a2a" })).toEqual({ url: "https://agent.example/a2a" });
    expect(jsonRpcEndpoint({ url: "https://agent.example/a2a", preferredTransport: "JSONRPC" })).toEqual({ url: "https://agent.example/a2a" });
  });

  it("accepts a root-relative url, resolved by the page that fetched the card", () => {
    expect(jsonRpcEndpoint({ url: "/api/resolve-examples/smb/runtime" })).toEqual({ url: "/api/resolve-examples/smb/runtime" });
  });

  it("follows a legacy card to its additional JSON-RPC interface when the preferred transport is another", () => {
    const card = {
      url: "https://agent.example/grpc", preferredTransport: "GRPC",
      additionalInterfaces: [{ url: "https://agent.example/grpc", transport: "GRPC" }, { url: "https://agent.example/rpc", transport: "JSONRPC" }],
    };
    expect(jsonRpcEndpoint(card)).toEqual({ url: "https://agent.example/rpc" });
  });

  it("does not post JSON-RPC to a legacy card that offers only another transport", () => {
    const result = jsonRpcEndpoint({ url: "https://agent.example/grpc", preferredTransport: "GRPC" });
    expect(result).toEqual({ problem: expect.stringContaining("GRPC") });
  });

  it("picks the first JSON-RPC interface of a card that lists supportedInterfaces and has no url", () => {
    const card = { supportedInterfaces: [
      { url: "https://agent.example/rest", protocolBinding: "HTTP+JSON", protocolVersion: "0.3" },
      { url: "https://agent.example/rpc-a", protocolBinding: "JSONRPC", protocolVersion: "0.3" },
      { url: "https://agent.example/rpc-b", protocolBinding: "JSONRPC", protocolVersion: "0.3" },
    ] };
    expect(jsonRpcEndpoint(card)).toEqual({ url: "https://agent.example/rpc-a" });
  });

  it("prefers supportedInterfaces over a top-level url, as the index's validator does", () => {
    const card = { url: "https://agent.example/legacy",
      supportedInterfaces: [{ url: "https://agent.example/rpc", protocolBinding: "JSONRPC", protocolVersion: "0.3" }] };
    expect(jsonRpcEndpoint(card)).toEqual({ url: "https://agent.example/rpc" });
  });

  it("skips a 1.0 JSON-RPC interface for a 0.3 one listed later", () => {
    const card = { supportedInterfaces: [
      { url: "https://agent.example/v1", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
      { url: "https://agent.example/v03", protocolBinding: "JSONRPC", protocolVersion: "0.3" },
    ] };
    expect(jsonRpcEndpoint(card)).toEqual({ url: "https://agent.example/v03" });
  });

  it("says so when the only JSON-RPC interface is A2A 1.0", () => {
    const card = { supportedInterfaces: [{ url: "https://agent.example/v1", protocolBinding: "JSONRPC", protocolVersion: "1.0" }] };
    expect(jsonRpcEndpoint(card)).toEqual({ problem: expect.stringMatching(/1\.0.*0\.3|0\.3.*1\.0/) });
  });

  it("says which bindings a card offers when none is JSON-RPC", () => {
    const card = { supportedInterfaces: [
      { url: "https://agent.example/g", protocolBinding: "GRPC", protocolVersion: "0.3" },
      { url: "https://agent.example/h", protocolBinding: "HTTP+JSON", protocolVersion: "0.3" },
    ] };
    const result = jsonRpcEndpoint(card);
    expect(result).toEqual({ problem: expect.stringContaining("GRPC") });
    expect((result as { problem: string }).problem).toContain("HTTP+JSON");
  });

  it.each([
    ["no url at all", {}],
    ["a url that is not a string", { url: 42 }],
    ["an empty interface list", { supportedInterfaces: [] }],
  ])("finds no runtime url in a card with %s", (_label, card) => {
    expect(jsonRpcEndpoint(card)).toEqual({ problem: "No runtime URL found in agent card." });
  });

  it.each(["javascript:alert(1)", "ftp://agent.example/a2a", "data:text/plain,x"])(
    "refuses to post to a non-HTTP url (%s)", (url) => {
      expect(jsonRpcEndpoint({ url })).toEqual({ problem: expect.stringContaining("HTTP") });
      expect(jsonRpcEndpoint({ supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: "0.3" }] }))
        .toEqual({ problem: expect.stringContaining("HTTP") });
    });

  it("refuses a card that is not an object", () => {
    expect(jsonRpcEndpoint(null)).toEqual({ problem: "No runtime URL found in agent card." });
    expect(jsonRpcEndpoint(["https://agent.example"])).toEqual({ problem: "No runtime URL found in agent card." });
  });
});
