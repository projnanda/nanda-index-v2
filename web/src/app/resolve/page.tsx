"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { ApiError, resolveAgent, fetchRegistryHop, fetchFactsUrl } from "@/lib/nanda-api";
import { CatalogEntryNotFound, isSingleResourceType, planRegistryHop } from "@/lib/catalogHop";
import type { ResolveResponse, CatalogEntry } from "@/lib/nanda-types";
import { resolutionSummary, type HopStatus } from "@/lib/resolutionStatus";
import { resolveExamples, type ExampleKind } from "@/lib/resolveExamples";
import { cn } from "@/lib/utils";
import { noUrlExplanation } from "@/lib/svcbPointer";
import { PERSONAL_DATA_CLASS } from "@/lib/analyticsPrivacy";
import { LINK_PRIVACY_NOTE, isPersonalValue, navigateDiscovery, useDiscoveryLocation } from "@/lib/discoveryLocation";
import { A2A_AGENT_CARD, A2aResponseError, messageSendRequest, readMessageSendResponse } from "@/lib/a2a";

// ── Types ─────────────────────────────────────────────────────────────────────

interface HopState {
  status: HopStatus;
  url?: string;
  data?: unknown;
  error?: string;
}

const IDLE: HopState = { status: "idle" };

/** How hop 4 is described: the URL the card advertises, and the A2A call made to it. */
const talkLabel = (agentUrl: string) => `POST ${agentUrl} · A2A message/send`;

// ── Components ────────────────────────────────────────────────────────────────

function HopCard({
  n, label, subtitle, hop, children, onRetry, busy, echoesInput = false,
}: {
  n: number; label: string; subtitle: string; hop: HopState; children?: React.ReactNode; onRetry?: () => void; busy?: boolean;
  /** The hop's URL or response repeats what the visitor typed: hide them from session replays. */
  echoesInput?: boolean;
}) {
  const colors: Record<HopStatus, string> = {
    idle:    "border-black/10 bg-white",
    loading: "border-indigo-200 bg-indigo-50",
    ok:      "border-emerald-200 bg-white",
    error:   "border-rose-200 bg-rose-50",
    skipped: "border-black/10 bg-slate-50",
  };
  const badgeColors: Record<HopStatus, string> = {
    idle:    "bg-slate-100 text-slate-400",
    loading: "bg-indigo-500 text-white animate-pulse",
    ok:      "bg-emerald-500 text-white",
    error:   "bg-rose-500 text-white",
    skipped: "bg-slate-200 text-slate-400",
  };

  return (
    <div className={cn("rounded-3xl border p-5 transition-colors", colors[hop.status])}>
      <div className="flex items-start gap-4">
        <div className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors",
          badgeColors[hop.status],
        )}>
          {hop.status === "ok" ? "✓" : hop.status === "error" ? "✕" : n}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-slate-950">{label}</p>
          <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          {hop.url && (
            <p className={cn(echoesInput && PERSONAL_DATA_CLASS, "mt-1 break-all font-mono text-[11px] text-slate-400")}>{hop.url}</p>
          )}
        </div>
      </div>

      {hop.status === "loading" && (
        <p className="ml-12 mt-3 text-xs text-indigo-500 animate-pulse">Fetching…</p>
      )}

      {hop.status === "skipped" && (
        <p className="ml-12 mt-3 text-sm text-slate-500">Skipped</p>
      )}

      {hop.status === "error" && (
        <div className="ml-12 mt-3 space-y-2">
          <p className={cn(PERSONAL_DATA_CLASS, "text-sm text-rose-700")}>{hop.error}</p>
          {onRetry && <button type="button" disabled={busy} onClick={onRetry} className="rounded-xl border border-rose-300 px-3 py-1 text-sm text-rose-800 disabled:opacity-50">Retry {label}</button>}
        </div>
      )}

      {hop.status === "ok" && hop.data !== undefined && (
        <details className="ml-12 mt-3">
          <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-700">
            View response
          </summary>
          <pre className={cn(echoesInput && PERSONAL_DATA_CLASS, "mt-2 overflow-x-auto rounded-2xl border border-black/5 bg-slate-950 p-4 text-xs text-slate-200")}>
            {JSON.stringify(hop.data, null, 2)}
          </pre>
        </details>
      )}

      {children && <div className="ml-12 mt-3">{children}</div>}
    </div>
  );
}

class InvalidDiscoveryResponse extends Error {}

function hopError(error: unknown): string {
  if (error instanceof InvalidDiscoveryResponse) return error.message;
  if (error instanceof A2aResponseError) return error.message;
  if (error instanceof ApiError) return `HTTP ${error.status}: ${error.message}`;
  if (error instanceof SyntaxError) return "The host returned a response that is not valid JSON.";
  return "The browser could not complete the request. Network, TLS, and cross-origin failures are not distinguishable here.";
}

// ── Main page ─────────────────────────────────────────────────────────────────

// The identifier lives in the address bar, so a trace survives a reload,
// follows back and forward, and can be shared as a link. Opening a link runs
// the discovery hops; the runtime request at hop 4 always waits for Send.
export default function ResolvePage() {
  const { state } = useDiscoveryLocation();
  const locator = (state.urn ?? "").trim();
  // A link may ask for a hosted demonstration only by naming both the fixture
  // and its own identifier. Anything else resolves through the public index.
  const example = resolveExamples.find((item) => item.kind === state.example && item.identifier === locator)?.kind ?? null;
  // Each address gets a fresh trace; the outgoing one's cleanup discards its pending hops.
  return <ResolveTrace key={JSON.stringify([locator, example])} initialLocator={locator} initialExample={example} />;
}

function ResolveTrace({ initialLocator, initialExample }: { initialLocator: string; initialExample: ExampleKind | null }) {
  const [locator, setLocator]   = useState(initialLocator);
  const [traceLocator, setTraceLocator] = useState("");
  const [traceExample, setTraceExample] = useState<ExampleKind | null>(null);
  const generation = useRef(0);
  const [resolving, setResolving] = useState(false);
  const [latency, setLatency]   = useState<number | null>(null);

  const [hop1, setHop1] = useState<HopState>(IDLE);
  const [hop2, setHop2] = useState<HopState>(IDLE);
  const [hop3, setHop3] = useState<HopState>(IDLE);
  const [hop4, setHop4] = useState<HopState>(IDLE);

  // Step 4 talk state
  const [agentUrl, setAgentUrl]       = useState("");
  const [taskInput, setTaskInput]     = useState("what time is it?");
  const [talking, setTalking]         = useState(false);

  async function onResolve(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    // Submitting a demonstration's identifier unchanged keeps it a demonstration.
    startResolve(locator, locator.trim() === initialLocator ? initialExample : null);
  }

  function startResolve(value: string, example: ExampleKind | null = null) {
    const urn = value.trim();
    if (!urn) return;
    // A new identifier changes the address, which mounts a fresh trace that runs it.
    navigateDiscovery({ urn, example: example ?? "" });
    // The same identifier again: the address has not changed, so run it here.
    if (urn === initialLocator && example === initialExample) void runResolve(urn, 1, example);
  }

  async function runResolve(value: string, from: 1 | 2 | 3 = 1, example: ExampleKind | null = null) {
    const requested = value.trim();
    if (!requested) return;
    const run = ++generation.current;
    const current = () => run === generation.current;
    setTraceLocator(requested);
    setTraceExample(example);
    setResolving(true);
    if (from === 1) setHop1(IDLE);
    if (from <= 2) setHop2(IDLE);
    setHop3(IDLE); setHop4(IDLE);
    setAgentUrl("");
    setTalking(false);
    setLatency(null);
    const t0 = performance.now();

    // ── Hop 1: NANDA Index ────────────────────────────────────────────────
    const h1url = example ? `/api/resolve-examples/${example}/index` : `/api/v1/resolve?locator=${encodeURIComponent(requested)}`;
    if (from === 1) setHop1({ status: "loading", url: `GET ${example ? "" : process.env.NEXT_PUBLIC_NANDA_INDEX_API_URL ?? ""}${h1url}` });

    let indexData = hop1.data as ResolveResponse;
    if (from === 1) try {
      indexData = example ? await fetchFactsUrl(h1url) as ResolveResponse : await resolveAgent(requested);
      if (!current()) return;
      setHop1({ status: "ok", url: `GET ${example ? "" : process.env.NEXT_PUBLIC_NANDA_INDEX_API_URL ?? ""}${h1url}`, data: indexData });
    } catch (err) {
      if (!current()) return;
      setHop1({ status: "error", url: h1url, error: hopError(err) });
      setHop2({ status: "skipped" }); setHop3({ status: "skipped" }); setHop4({ status: "skipped" });
      setLatency(Math.round(performance.now() - t0));
      setResolving(false);
      return;
    }

    // ── Hop 2: Registry ───────────────────────────────────────────────────
    const { url: entryUrl, type: entryType } = indexData.entry;
    if (!entryUrl) {
      setHop2({ status: "skipped", url: noUrlExplanation(indexData.entry) });
      setHop3({ status: "skipped" }); setHop4({ status: "skipped" });
      setResolving(false);
      setLatency(Math.round(performance.now() - t0));
      return;
    }

    const isDirectCard = isSingleResourceType(entryType);
    const h2url = planRegistryHop(indexData).steps[0]!.url;

    if (from <= 2) setHop2({ status: "loading", url: `GET ${h2url}` });

    let catalogEntry = hop2.data as CatalogEntry;
    if (from <= 2) try {
      const hop = await fetchRegistryHop(indexData);
      if (!current()) return;
      if (hop.kind === "catalog") {
        // The identifier names the catalog itself: its entries are the result.
        const count = hop.document.entries.length;
        setHop2({ status: "ok", url: `GET ${hop.url}`, data: hop.document });
        setHop3({ status: "skipped",
          url: `This identifier names a catalog of ${count} entr${count === 1 ? "y" : "ies"}. Resolve one of their identifiers to continue.` });
        setHop4({ status: "skipped" });
        setResolving(false);
        setLatency(Math.round(performance.now() - t0));
        return;
      }
      catalogEntry = hop.entry;
      if (!catalogEntry || typeof catalogEntry !== "object" || Array.isArray(catalogEntry)) {
        throw new InvalidDiscoveryResponse("The source response must be a JSON object containing a catalog entry or card.");
      }
      if (catalogEntry.url !== undefined && typeof catalogEntry.url !== "string") {
        throw new InvalidDiscoveryResponse("The source response contains an invalid card URL.");
      }
      setHop2({ status: "ok", url: `GET ${hop.url}`, data: catalogEntry });
    } catch (err) {
      if (!current()) return;
      setHop2({ status: "error", url: h2url,
        error: err instanceof CatalogEntryNotFound ? err.message : hopError(err) });
      setHop3({ status: "skipped" }); setHop4({ status: "skipped" });
      setResolving(false);
      setLatency(Math.round(performance.now() - t0));
      return;
    }

    // ── Hop 3: Agent facts URL ─────────────────────────────────────────────
    const h3url = isDirectCard ? entryUrl : catalogEntry.url;
    if (!h3url) {
      setHop3({ status: "skipped", url: "Catalog entry embeds the artifact inline (no URL to fetch)." });
      setHop4({ status: "skipped" });
      setResolving(false);
      setLatency(Math.round(performance.now() - t0));
      return;
    }
    setHop3({ status: "loading", url: `GET ${h3url}` });

    let facts: unknown;
    try {
      // A direct card was fetched at hop 2. Its url is the runtime, not another card.
      facts = isDirectCard ? catalogEntry : await fetchFactsUrl(h3url);
      if (!current()) return;
      setHop3({ status: "ok", url: isDirectCard ? `Card received from ${h3url} at hop 2` : `GET ${h3url}`, data: facts });
      // Hop 4 speaks A2A: an A2A agent serves JSON-RPC at the url its card advertises.
      const endpoint = (facts as Record<string, unknown>)?.url as string | undefined;
      const cardType = isDirectCard ? entryType : catalogEntry.mediaType;
      if (!endpoint) {
        setHop4({ status: "skipped", url: "No runtime URL found in agent card." });
      } else if (cardType !== A2A_AGENT_CARD) {
        setHop4({ status: "skipped",
          url: `This card is ${cardType ? cardType : "of an undeclared type"}. Talk with agent sends A2A message/send, so it only invokes ${A2A_AGENT_CARD} cards.` });
      } else {
        setAgentUrl(endpoint);
        setHop4({ status: "idle", url: talkLabel(endpoint) });
      }
    } catch (err) {
      if (!current()) return;
      setHop3({
        status: "error",
        url: h3url,
        error: hopError(err),
      });
      setHop4({ status: "skipped" });
    }

    setLatency(Math.round(performance.now() - t0));
    setResolving(false);
  }

  async function onTalk(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    await talkToAgent();
  }

  async function talkToAgent() {
    if (!agentUrl) return;
    const run = generation.current;
    setTalking(true);
    setHop4((h) => ({ ...h, status: "loading" }));
    try {
      const request = messageSendRequest(taskInput);
      const res = await fetch(agentUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(request),
      });
      if (!res.ok) throw new ApiError(`Agent returned ${res.status}`, res.status);
      const data = readMessageSendResponse(await res.json(), request.id);
      if (run !== generation.current) return;
      setHop4({ status: "ok", url: talkLabel(agentUrl), data });
    } catch (err) {
      if (run !== generation.current) return;
      setHop4({
        status: "error",
        url: talkLabel(agentUrl),
        error: hopError(err),
      });
    } finally {
      if (run === generation.current) setTalking(false);
    }
  }

  // Run the trace this address names, and discard its pending hops on the way out.
  const restoreTrace = useEffectEvent((urn: string, example: ExampleKind | null) => {
    void runResolve(urn, 1, example);
  });
  useEffect(() => {
    if (initialLocator) restoreTrace(initialLocator, initialExample);
    return () => {
      generation.current += 1;
    };
  }, [initialLocator, initialExample]);

  const anyActive = [hop1, hop2, hop3, hop4].some((h) => h.status !== "idle");

  return (
    <PageShell
      title="Resolve Agent"
      description="Resolve a resource identifier to the appropriate discovery entry point."
    >
      {/* Search bar */}
      <form onSubmit={onResolve} className="mb-8 flex gap-3">
        <input
          aria-label="Resource identifier"
          value={locator}
          onChange={(e) => setLocator(e.target.value)}
          placeholder="urn:air:example.org:agent:orders"
          className="flex-1 rounded-2xl border border-black/10 bg-white px-5 py-3 font-mono text-sm outline-none focus:ring-2 focus:ring-slate-300"
        />
        <button
          type="submit"
          disabled={resolving || !locator.trim()}
          className="rounded-2xl bg-slate-950 px-6 py-3 text-sm font-medium text-white disabled:opacity-60"
        >
          {resolving ? "Resolving…" : "Resolve"}
        </button>
      </form>

      <div className="mb-6">
        <p className="mb-2 text-xs text-slate-500">Hosted demonstrations. These examples use this site&apos;s sample index and cards, and make no external calls.</p>
        <div className="flex flex-wrap gap-2">
          {resolveExamples.map((example) => (
            <button key={example.kind} type="button" disabled={resolving || talking}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-50"
              onClick={() => startResolve(example.identifier, example.kind)}>
              {example.label}
            </button>
          ))}
        </div>
      </div>
      {isPersonalValue(traceLocator) && <p className="mb-4 text-xs text-slate-600">{LINK_PRIVACY_NOTE}</p>}
      {traceExample && <p role="note" className="mb-4 text-sm text-slate-600">Demonstration trace: the first hop uses a controlled sample index. Results do not describe a registered production entry.</p>}

      {latency !== null && (
        <p role="status" className="mb-4 text-xs text-slate-500">
          {resolutionSummary([hop1.status, hop2.status, hop3.status])} · {latency} ms. Document fetching does not establish endpoint availability.
        </p>
      )}

      {[hop1, hop2, hop3, hop4].some((hop) => hop.status === "error") && (
        <a className="mb-4 inline-block text-sm text-brand-600 underline" target="_blank" rel="noopener noreferrer"
          href={`https://github.com/projnanda/nanda-index-v2/issues/new?${new URLSearchParams({ title: "Broken discovery entry", body: `Identifier: ${traceLocator}\nFailed hop: ${[hop1, hop2, hop3, hop4].findIndex((hop) => hop.status === "error") + 1}\nPlease describe what happened. This report includes the identifier.` })}`}>
          Report broken entry
        </a>
      )}

      {/* Hops */}
      {anyActive && (
        <div className="space-y-3">
          {/* Connector line */}
          <div className="relative space-y-3">

            <HopCard
              n={1}
              label={traceExample ? "Example Index" : "NANDA Index"}
              subtitle="Each entry points to the correct next discovery object for a given resource identifier."
              hop={hop1}
              echoesInput
              busy={resolving || talking}
              onRetry={() => void runResolve(traceLocator, 1, traceExample)}
            />

            {hop1.status !== "idle" && (
              <>
                <div className="mx-auto h-5 w-px bg-slate-200" />

                <HopCard
                  n={2}
                  label="Agent Source"
                  subtitle="The requester follows the discovery path specified by the entry."
                  hop={hop2}
              busy={resolving || talking}
              onRetry={() => void runResolve(traceLocator, 2, traceExample)}
                />

                {hop2.status !== "idle" && (
                  <>
                    <div className="mx-auto h-5 w-px bg-slate-200" />

                    <HopCard
                      n={3}
                      label="Agent Card"
                      subtitle="A2A Agent Cards define how to interact with individual agents."
                      hop={hop3}
              busy={resolving || talking}
              onRetry={() => void runResolve(traceLocator, 3, traceExample)}
                    />

                    {hop3.status !== "idle" && (
                      <>
                        <div className="mx-auto h-5 w-px bg-slate-200" />

                        <HopCard
                          n={4}
                          label="Talk with agent"
                          subtitle="Invoke the selected resource through its supported protocol."
                          hop={hop4}
                          echoesInput
              busy={resolving || talking}
              onRetry={() => void talkToAgent()}
                        >
                          {agentUrl && hop4.status !== "skipped" && (
                            <form onSubmit={onTalk} className="flex gap-2 mt-1">
                              <input
                                value={taskInput}
                                onChange={(e) => setTaskInput(e.target.value)}
                                placeholder="what time is it?"
                                className="flex-1 rounded-2xl border border-black/10 bg-white px-4 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-slate-300"
                              />
                              <button
                                type="submit"
                                disabled={talking}
                                className="rounded-2xl bg-emerald-700 px-5 py-2 text-sm font-medium text-white disabled:opacity-60"
                              >
                                {talking ? "…" : "Send"}
                              </button>
                            </form>
                          )}
                        </HopCard>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {!anyActive && (
        <div className="rounded-3xl border border-black/10 bg-white p-8 text-center">
          <p className="text-sm text-slate-400">
            Enter a URN above to trace the resolution hops.
          </p>
          <p className="mt-2 font-mono text-xs text-slate-300">
            Choose a hosted demonstration above, or enter an identifier from Explore.
          </p>
        </div>
      )}
    </PageShell>
  );
}
