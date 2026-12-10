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

const NO_RUNTIME_URL = "No runtime URL found in agent card.";

/** Where to send message/send, or why this card offers nowhere to send it. */
export type JsonRpcEndpoint = { url: string } | { problem: string };

/** An absolute http(s) URL, or a relative one resolved by the page that fetched the card. */
function isHttpUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value, "http://relative.invalid").protocol);
  } catch {
    return false;
  }
}

function usable(url: string): JsonRpcEndpoint {
  return isHttpUrl(url) ? { url } : { problem: "The card's JSON-RPC URL is not an HTTP(S) URL, so it is not called." };
}

/** True for an A2A 0.x protocol version, the message/send shape this client speaks. */
function isA2a03(version: unknown): boolean {
  return typeof version === "string" && /^0\./.test(version.trim());
}

/**
 * The URL that serves A2A JSON-RPC for this card, read the way the index's
 * card validator reads cards (server/src/services/cardValidation.ts):
 *
 * - With `supportedInterfaces`, the first entry whose protocolBinding is
 *   JSONRPC and whose protocolVersion is 0.x. A top-level url is then not
 *   used, as the validator does not check it.
 * - Otherwise the legacy top-level `url`, which serves `preferredTransport`
 *   (JSONRPC when absent), or else the first JSONRPC `additionalInterfaces`
 *   entry.
 *
 * JSON-RPC is never posted to a URL that the card says serves another
 * transport (GRPC, HTTP+JSON), or to an A2A 1.0 interface, whose methods and
 * message shape differ from 0.3 message/send.
 */
export function jsonRpcEndpoint(card: unknown): JsonRpcEndpoint {
  if (!isObject(card)) return { problem: NO_RUNTIME_URL };
  const interfaces = card.supportedInterfaces;
  if (Array.isArray(interfaces)) {
    const entries = interfaces.filter(isObject);
    const jsonRpc = entries.filter((item) => item.protocolBinding === "JSONRPC" && typeof item.url === "string" && item.url);
    const current = jsonRpc.find((item) => isA2a03(item.protocolVersion));
    if (current) return usable(current.url as string);
    if (jsonRpc.length) {
      const versions = [...new Set(jsonRpc.map((item) => String(item.protocolVersion ?? "unspecified")))].join(", ");
      return { problem: `This card's JSON-RPC interface is A2A ${versions}. Talk with agent sends A2A 0.3 message/send, so it does not call it.` };
    }
    const bindings = [...new Set(entries.map((item) => item.protocolBinding).filter((b): b is string => typeof b === "string" && !!b))];
    return bindings.length
      ? { problem: `This card offers ${bindings.join(", ")} but no JSON-RPC interface. Talk with agent sends JSON-RPC message/send, so it does not call it.` }
      : { problem: NO_RUNTIME_URL };
  }
  if (typeof card.url !== "string" || !card.url) return { problem: NO_RUNTIME_URL };
  const preferred = typeof card.preferredTransport === "string" && card.preferredTransport ? card.preferredTransport : "JSONRPC";
  if (preferred === "JSONRPC") return usable(card.url);
  const additional = Array.isArray(card.additionalInterfaces) ? card.additionalInterfaces.filter(isObject) : [];
  const alternative = additional.find((item) => item.transport === "JSONRPC" && typeof item.url === "string" && item.url);
  if (alternative) return usable(alternative.url as string);
  return { problem: `This card's url serves ${preferred}, and it lists no JSON-RPC interface. Talk with agent sends JSON-RPC message/send, so it does not call it.` };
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
