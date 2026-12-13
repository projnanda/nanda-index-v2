import { useState } from "react";
import type { AgentCandidate } from "@/lib/nanda-types";
import { ApiError, fetchFactsUrl } from "@/lib/nanda-api";
import { externalHref } from "@/lib/externalHref";
import { JsonPanel } from "@/components/JsonPanel";

const BASIS_LABEL: Record<AgentCandidate["provenance"]["basis"], string> = {
  agent_search: "enterprise registry",
  single_agent_org: "direct card",
  federated: "federated (ora.ai)",
};

export function AgentCandidateCard({
  candidate,
  best = false,
}: {
  candidate: AgentCandidate;
  best?: boolean;
}) {
  const [resolving, setResolving] = useState(false);
  const [resolved, setResolved] = useState<unknown>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);

  async function handleResolve() {
    setResolving(true);
    setResolveError(null);
    setResolved(null);
    const url = externalHref(candidate.url);
    if (!url) {
      setResolveError(`${candidate.url} is not an http(s) URL.`);
      setResolving(false);
      return;
    }
    try {
      const data = await fetchFactsUrl(url);
      setResolved(data);
    } catch (err) {
      setResolveError(
        err instanceof ApiError
          ? `${candidate.url} returned ${err.status}: ${err.message}`
          : `Could not reach ${candidate.url} (network error or CORS).`,
      );
    } finally {
      setResolving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm transition hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-950">{candidate.displayName}</p>
            {best && (
              <span className="rounded-full bg-accent-teal px-2.5 py-0.5 text-xs font-semibold text-accent-teal-ink">
                Best match
              </span>
            )}
          </div>
          <p className="mt-0.5 font-mono text-xs text-slate-500">{candidate.identifier}</p>
          {candidate.description && (
            <p className="mt-1 text-sm text-slate-600">{candidate.description}</p>
          )}
          <a
            href={externalHref(candidate.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 block truncate font-mono text-xs text-indigo-600 hover:underline"
          >
            {candidate.url}
          </a>
          {candidate.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {candidate.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-black/10 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-600"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="shrink-0 text-right text-xs text-slate-400">
          <p>score {candidate.score.toFixed(2)}</p>
          <p className="mt-0.5">{BASIS_LABEL[candidate.provenance.basis]}</p>
          <p className="mt-0.5 font-mono">{candidate.provenance.orgId}</p>
          <button
            type="button"
            onClick={handleResolve}
            disabled={resolving}
            className="mt-2 rounded-full border border-slate-950 bg-slate-950 px-3 py-1 text-xs font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resolving ? "Resolving…" : "Resolve"}
          </button>
        </div>
      </div>

      {resolveError && (
        <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
          {resolveError}
        </div>
      )}
      {resolved !== null && (
        <div className="mt-3">
          <JsonPanel data={resolved} />
        </div>
      )}
    </div>
  );
}
