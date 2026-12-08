import { exampleResponse, isExampleKind } from "@/lib/resolveExamples";

type Context = { params: Promise<{ kind: string; path: string[] }> };
export async function GET(_request: Request, context: Context) {
  const { kind, path } = await context.params;
  // Root-relative links: the client resolves them against the origin it is
  // already on. Building them from the Host header leaked the internal port
  // behind the proxy (https://nandaindex.org:3000/…) and reflected any Host.
  const body = exampleResponse(kind, path);
  return body === null ? Response.json({ error: "Example resource not found" }, { status: 404 }) : Response.json(body);
}

const rpcError = (id: unknown, code: number, message: string) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * The example agents' runtime, at the url their cards advertise. It speaks A2A
 * as any agent does: JSON-RPC 2.0 message/send at the card's url (#58).
 */
export async function POST(request: Request, context: Context) {
  const { kind, path } = await context.params;
  if (!isExampleKind(kind) || path.join("/") !== "runtime") return Response.json({ error: "Example resource not found" }, { status: 404 });
  let call: unknown;
  try {
    call = await request.json();
  } catch {
    return rpcError(null, -32700, "Parse error");
  }
  if (typeof call !== "object" || call === null || Array.isArray(call)) return rpcError(null, -32600, "Invalid Request");
  const { jsonrpc, method } = call as Record<string, unknown>;
  // Only an id of a JSON-RPC type is echoed; anything else could carry the caller's text back.
  const rawId = (call as Record<string, unknown>).id;
  const id = typeof rawId === "string" || typeof rawId === "number" ? rawId : null;
  if (jsonrpc !== "2.0") return rpcError(id, -32600, "Invalid Request");
  if (method !== "message/send") return rpcError(id, -32601, "Method not found");
  // Do not retain or echo the caller's task text. This is a fixed demo.
  return Response.json({
    jsonrpc: "2.0", id,
    result: {
      kind: "task", id: `demo-${kind}`, contextId: "demonstration", status: { state: "completed" },
      artifacts: [{ name: "demonstration", parts: [{ kind: "text", text: "The controlled example completed. No external service was called." }] }],
      metadata: { demonstration: true },
    },
  });
}
