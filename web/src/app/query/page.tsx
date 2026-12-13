"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageShell } from "@/components/PageShell";
import { StatusBadge } from "@/components/StatusBadge";
import { JsonPanel } from "@/components/JsonPanel";
import { TableEmptyState } from "@/components/TableEmptyState";
import { AgentCandidateCard } from "@/components/AgentCandidateCard";
import { ApiError, getIndexRecord, searchIndexRecords, resolveAgent, fetchRegistryHop, agenticSearch } from "@/lib/nanda-api";
import { CatalogEntryNotFound } from "@/lib/catalogHop";
import { externalHref } from "@/lib/externalHref";
import type { IndexRecord, IndexCatalogEntry, SearchResponse, ResolveResponse, CatalogEntry, CatalogDocument, AgenticSearchResponse } from "@/lib/nanda-types";
import { entryOps } from "@/lib/air";
import { noUrlExplanation } from "@/lib/svcbPointer";
import { PERSONAL_DATA_CLASS } from "@/lib/analyticsPrivacy";
import { LINK_PRIVACY_NOTE, isPersonalValue, navigateDiscovery, useDiscoveryLocation } from "@/lib/discoveryLocation";

// urn:air:<publisher-FQDN>:<namespace...>:<short-name>
const URN_RE = /^urn:air:[^:\s]+(:[^:\s]+){2,}$/i;

type Mode = "org_id" | "search" | "agentic";

// Agentic search is hidden for now; add "agentic" back first here to re-enable it.
const VISIBLE_MODES: readonly Mode[] = ["search", "org_id"];
const DEFAULT_MODE: Mode = "search";

/**
 * The mode a link asks for. A mode the page does not offer falls back to the
 * default, so a shared link cannot run a search the page itself has hidden.
 */
function modeFromLink(value: string | undefined): Mode {
  return VISIBLE_MODES.find((mode) => mode === value) ?? DEFAULT_MODE;
}

type ResultKind = "single" | "search" | "resolve" | "agentic";

interface QueryResult {
  kind: ResultKind;
  single?: IndexCatalogEntry;
  search?: SearchResponse;
  resolve?: ResolveResponse;
  agent?: CatalogEntry | null;   // hop-2 agent record for URN queries
  catalog?: CatalogDocument;     // hop-2 catalog, when the URN names a catalog itself
  agentError?: string;
  agentic?: AgenticSearchResponse;
}

/** A GET /api/v1/index/:org_id entry (paper AI Catalog shape). */
function IndexEntryCard({ entry }: { entry: IndexCatalogEntry }) {
  const ops = entryOps(entry);
  return (
    <div className="flex items-start justify-between rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="font-semibold text-slate-950">{entry.displayName}</p>
          <StatusBadge status={ops.status} />
        </div>
        <p className="mt-0.5 break-all font-mono text-xs text-slate-500">{entry.identifier}</p>
        {entry.publisher && <p className="mt-1 text-sm text-slate-600">{entry.publisher.identifier}</p>}
        {entry.url && <p className="mt-0.5 truncate font-mono text-xs text-slate-400">{entry.url}</p>}
      </div>
      <div className="ml-4 shrink-0 text-right text-xs text-slate-400">
        TTL {ops.ttlSeconds}s
        {ops.domainVerified && <span className="ml-2 text-emerald-600">✓ verified</span>}
      </div>
    </div>
  );
}

function IndexRecordCard({ org }: { org: IndexRecord }) {
  const router = useRouter();
  return (
    <div
      className="flex cursor-pointer items-start justify-between rounded-2xl border border-black/10 bg-white p-4 shadow-sm transition hover:shadow-md"
      onClick={() => router.push(`/`)}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="font-semibold text-slate-950">{org.display_name}</p>
          <StatusBadge status={org.status} />
        </div>
        <p className="mt-0.5 font-mono text-xs text-slate-500">{org.org_id}</p>
        <p className="mt-1 text-sm text-slate-600">{org.domain}</p>
        {org.registry_url && (
          <p className="mt-0.5 truncate font-mono text-xs text-slate-400">{org.registry_url}</p>
        )}
      </div>
      <div className="ml-4 shrink-0 text-right text-xs text-slate-400">
        TTL {org.ttl_seconds}s
        {org.domain_verified && (
          <span className="ml-2 text-emerald-600">✓ verified</span>
        )}
      </div>
    </div>
  );
}

/** Hop 2 of a URN query: follow the index entry to its registry, or explain why that is not possible. */
async function followRegistry(indexData: ResolveResponse): Promise<Pick<QueryResult, "agent" | "catalog" | "agentError">> {
  if (!indexData.entry.url) return { agent: null, agentError: noUrlExplanation(indexData.entry) };
  try {
    const hop = await fetchRegistryHop(indexData);
    return hop.kind === "catalog" ? { agent: null, catalog: hop.document } : { agent: hop.entry };
  } catch (err) {
    const agentError = err instanceof ApiError
      ? `Registry returned ${err.status}: ${err.message}`
      : err instanceof CatalogEntryNotFound
        ? err.message
        : "Could not reach the registry server.";
    return { agent: null, agentError };
  }
}

/**
 * Run one query. `isCurrent` is asked between hops, so a query the visitor has
 * already navigated away from stops instead of contacting the registry.
 */
async function executeQuery(q: string, mode: Mode, isCurrent: () => boolean): Promise<QueryResult | null> {
  // URN input: hop 1 resolves via NANDA Index, hop 2 fetches the agent from the registry
  if (URN_RE.test(q)) {
    const indexData = await resolveAgent(q);
    if (!isCurrent()) return null;
    return { kind: "resolve", resolve: indexData, ...(await followRegistry(indexData)) };
  }
  if (mode === "org_id") return { kind: "single", single: await getIndexRecord(q) };
  if (mode === "agentic") return { kind: "agentic", agentic: await agenticSearch(q) };
  return { kind: "search", search: await searchIndexRecords(q) };
}

function queryErrorMessage(err: unknown): string {
  return err instanceof ApiError ? `${err.status}: ${err.message}` : "Query failed. Check your input and try again.";
}

// The query and mode live in the address bar, so a result survives a reload,
// follows back and forward, and can be shared as a link.
export default function QueryPage() {
  const { state } = useDiscoveryLocation();
  const query = (state.locator ?? state.q ?? "").trim();
  const mode = modeFromLink(state.mode);
  // Each address gets a fresh view: its own form, result and in-flight request.
  // The outgoing view's cleanup stops its response from appearing in the new one.
  return <QueryView key={JSON.stringify([query, mode])} initialQuery={query} initialMode={mode} />;
}

function QueryView({ initialQuery, initialMode }: { initialQuery: string; initialMode: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [loading, setLoading] = useState(initialQuery !== "");
  const [error, setError] = useState<string | null>(null);
  // Bumped to run the same query again.
  const [attempt, setAttempt] = useState(0);

  // Detect whether input looks like a URN, which affects the placeholder and routing
  const isUrn = URN_RE.test(query.trim());

  useEffect(() => {
    if (!initialQuery) return;
    let active = true;
    const started = performance.now();
    executeQuery(initialQuery, initialMode, () => active)
      .then((value) => {
        if (active) setResult(value);
      })
      .catch((err: unknown) => {
        if (active) setError(queryErrorMessage(err));
      })
      .finally(() => {
        if (!active) return;
        setLatency(Math.round(performance.now() - started));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialQuery, initialMode, attempt]);

  function runQuery(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    const urn = URN_RE.test(q);
    // A new query changes the address, which mounts a fresh view that runs it.
    navigateDiscovery({ q: urn ? "" : q, locator: urn ? q : "", mode: mode === DEFAULT_MODE ? "" : mode });
    if (q !== initialQuery || mode !== initialMode) return;
    // The same query again: the address has not changed, so run it here.
    setLoading(true);
    setError(null);
    setResult(null);
    setLatency(null);
    setAttempt((value) => value + 1);
  }

  const placeholder =
    isUrn
      ? "URN detected. Will resolve via NANDA Index"
      : mode === "org_id"
        ? "moon-bakery"
        : mode === "agentic"
          ? "Help me place an order for a custom cake"
          : "bakery  or  urn:air:moonbakery39.com:agent:orders";

  return (
    <PageShell
      title="Discover"
      description="Look up an organization by org ID, keyword, or URN."
    >
      <form
        className="space-y-4 rounded-3xl border border-black/10 bg-white p-5 shadow-sm"
        onSubmit={runQuery}
      >
        {/* Mode selector, hidden when URN is detected */}
        {!isUrn && (
          <div className="flex flex-wrap gap-2">
            {VISIBLE_MODES.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setMode(key)}
                className={`rounded-full border px-4 py-2 text-sm transition ${mode === key
                  ? "border-slate-950 bg-slate-950 text-white"
                  : "border-black/10 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
              >
                {key === "org_id" ? "By Org ID" : key === "agentic" ? "Agentic Search" : "Keyword Search"}
              </button>
            ))}
          </div>
        )}

        {/* URN hint */}
        {isUrn && (
          <p className="text-xs text-indigo-600">
            URN detected. Resolving via NANDA Index
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <input
            aria-label="Discovery query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="rounded-2xl border border-black/10 px-4 py-3 font-mono text-sm outline-none focus:ring-2 focus:ring-slate-300"
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Running…" : "Run"}
          </button>
        </div>

        {latency !== null && (
          <p className="text-xs text-slate-400">Latency: {latency} ms</p>
        )}
      </form>

      {isPersonalValue(initialQuery) && <p className="mt-4 text-xs text-slate-600">{LINK_PRIVACY_NOTE}</p>}

      <div className="mt-6 space-y-4">
        {error && (
          <div className={`${PERSONAL_DATA_CLASS} rounded-3xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700`}>
            {error}
          </div>
        )}

        {/* Single org result */}
        {result?.kind === "single" && result.single && (
          <>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500">
              Index record
            </p>
            <IndexEntryCard entry={result.single} />
            <JsonPanel data={result.single} />
          </>
        )}

        {/* Search results */}
        {result?.kind === "search" && result.search && (
          <>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500">
              {result.search.count === 0
                ? "No results"
                : <>{result.search.count} result{result.search.count !== 1 ? "s" : ""} for &ldquo;<span className={PERSONAL_DATA_CLASS}>{result.search.query}</span>&rdquo;</>}
            </p>
            {result.search.results.length === 0 ? (
              <TableEmptyState
                title="No organizations found"
                description={<>No active organizations match &ldquo;<span className={PERSONAL_DATA_CLASS}>{result.search.query}</span>&rdquo;.</>}
              />
            ) : (
              <div className="space-y-2">
                {result.search.results.map((org) => (
                  <IndexRecordCard key={org.org_id} org={org} />
                ))}
              </div>
            )}
            <JsonPanel data={result.search} mask />
          </>
        )}

        {/* Agentic search results: ranked agent candidates */}
        {result?.kind === "agentic" && result.agentic && (
          <>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500">
              {result.agentic.count === 0
                ? "No candidates"
                : <>{result.agentic.count} candidate{result.agentic.count !== 1 ? "s" : ""} for &ldquo;<span className={PERSONAL_DATA_CLASS}>{result.agentic.query}</span>&rdquo;</>}
              <span className="ml-2 normal-case text-slate-400">
                ({result.agentic.orgsQueried} org{result.agentic.orgsQueried !== 1 ? "s" : ""} queried, {result.agentic.tookMs}ms)
              </span>
            </p>
            {result.agentic.orgsUnreachable.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
                Unreachable: {result.agentic.orgsUnreachable.join(", ")}
              </div>
            )}
            {result.agentic.candidates.length === 0 ? (
              <TableEmptyState
                title="No agent candidates found"
                description={<>No active agents match &ldquo;<span className={PERSONAL_DATA_CLASS}>{result.agentic.query}</span>&rdquo;.</>}
              />
            ) : (
              <div className="space-y-2">
                {result.agentic.candidates.map((candidate) => (
                  <AgentCandidateCard
                    key={candidate.identifier}
                    candidate={candidate}
                    best={candidate.identifier === result.agentic!.resolved?.identifier}
                  />
                ))}
              </div>
            )}
            <JsonPanel data={result.agentic} mask />
          </>
        )}

        {/* URN resolve result: hop 1 (index) plus hop 2 (agent record) */}
        {result?.kind === "resolve" && result.resolve && (
          <>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500">
              Index match: <span className={`${PERSONAL_DATA_CLASS} font-mono normal-case`}>{result.resolve.locator}</span>
            </p>

            {/* Hop 1: NANDA Index record */}
            <div>
              <p className="mb-1 text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400">
                Hop 1: NANDA Index
              </p>
              <IndexEntryCard entry={result.resolve.entry} />
            </div>

            {/* Hop 2: Agent record from the registry server */}
            <div>
              <p className="mb-1 text-[11px] font-medium uppercase tracking-[0.16em] text-slate-400">
                {result.catalog ? "Hop 2: Catalog" : "Hop 2: Agent record"}
              </p>
              {result.catalog ? (
                <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm space-y-2">
                  <p className="text-sm text-slate-600">
                    This identifier names a catalog of {result.catalog.entries.length}{" "}
                    {result.catalog.entries.length === 1 ? "entry" : "entries"}. Resolve one of their identifiers to continue.
                  </p>
                  <ul className="divide-y divide-black/5">
                    {result.catalog.entries.map((entry) => (
                      <li key={entry.identifier} className="py-2">
                        <p className="text-sm font-semibold text-slate-950">{entry.displayName}</p>
                        <p className="break-all font-mono text-xs text-slate-500">{entry.identifier}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : result.agentError ? (
                <div className={`${PERSONAL_DATA_CLASS} rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700`}>
                  {result.agentError}
                </div>
              ) : result.agent ? (
                <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm space-y-2">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-slate-950">{result.agent.displayName}</p>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] text-emerald-700">
                      {result.agent.identifier}
                    </span>
                  </div>
                  {result.agent.description && (
                    <p className="text-sm text-slate-600">{result.agent.description}</p>
                  )}
                  <a href={externalHref(result.agent.url)} target="_blank" rel="noopener noreferrer"
                    className="block truncate font-mono text-xs text-indigo-600 hover:underline">
                    {result.agent.url}
                  </a>
                  {(result.agent.tags ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(result.agent.tags ?? []).map((tag) => (
                        <span key={tag} className="rounded-full border border-black/10 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-600">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <JsonPanel data={{ hop1_index: result.resolve, hop2: result.catalog ?? result.agent }} mask />
          </>
        )}

        {/* Empty state */}
        {!result && !error && (
          <TableEmptyState
            title="No query yet"
            description='Try keyword, or a full URN like "urn:air:moonbakery39.com:agent:orders".'
          />
        )}
      </div>
    </PageShell>
  );
}
