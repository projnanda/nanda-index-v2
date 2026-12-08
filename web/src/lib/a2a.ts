/**
 * The smallest A2A client the Resolve page needs: one JSON-RPC 2.0
 * `message/send` to the URL an A2A Agent Card advertises, and a strict reading
 * of the answer. A2A agents serve JSON-RPC at the card's `url` itself; there is
 * no `/run` sub-path in the protocol (#58).
 *
 * The message uses the A2A 0.3 shape (`kind`-tagged parts), which is what the
 * cards in this index and the repository's own demo agent declare.
 */

export const A2A_AGENT_CARD = "application/a2a-agent-card+json";

/** An agent's error text is shown to the visitor: keep it a readable length. */
const MAX_ERROR_MESSAGE = 300;

export interface MessageSendRequest {
  jsonrpc: "2.0";
  id: string;
  method: "message/send";
  params: {
    message: {
      kind: "message";
      messageId: string;
      role: "user";
      parts: { kind: "text"; text: string }[];
    };
  };
}

/** A reply that is not a usable answer to the request: shown as the hop's error. */
export class A2aResponseError extends Error {}

export function messageSendRequest(
  text: string,
  id: string = crypto.randomUUID(),
  messageId: string = crypto.randomUUID(),
): MessageSendRequest {
  return {
    jsonrpc: "2.0",
    id,
    method: "message/send",
    params: { message: { kind: "message", messageId, role: "user", parts: [{ kind: "text", text }] } },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The `result` of a JSON-RPC 2.0 answer to the request with `requestId`.
 * Throws A2aResponseError for an error answer, for a reply that is not JSON-RPC
 * 2.0, and for a result that answers some other request.
 */
export function readMessageSendResponse(answer: unknown, requestId: string): unknown {
  if (!isObject(answer) || answer.jsonrpc !== "2.0") {
    throw new A2aResponseError("The agent's reply is not a JSON-RPC 2.0 response.");
  }
  if ("error" in answer) {
    const error = answer.error;
    if (!isObject(error)) throw new A2aResponseError("The agent's reply carries a malformed JSON-RPC error.");
    const code = typeof error.code === "number" ? error.code : "unknown";
    const message = typeof error.message === "string" ? error.message.slice(0, MAX_ERROR_MESSAGE) : "no message";
    // An error may carry a null id: JSON-RPC uses it when the request could not be read.
    throw new A2aResponseError(`JSON-RPC error ${code}: ${message}`);
  }
  if (!("result" in answer)) {
    throw new A2aResponseError("The agent's reply has neither a result nor an error.");
  }
  if (answer.id !== requestId) {
    throw new A2aResponseError("The agent's reply does not match the request it was sent (JSON-RPC id differs).");
  }
  return answer.result;
}
