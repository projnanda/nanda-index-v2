import { describe, expect, it } from "vitest";
import { A2A_AGENT_CARD, A2aResponseError, messageSendRequest, readMessageSendResponse } from "./a2a";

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
