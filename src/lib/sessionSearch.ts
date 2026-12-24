import FlexSearch from "flexsearch";
import type { SessionMeta } from "@/types";

export interface SearchRequest {
  query: string;
  documents?: string[];
}

export interface SearchResponse {
  query: string;
  matches: number[];
}

export function sessionDocuments(sessions: SessionMeta[]) {
  return sessions.map((s) =>
    [s.sessionId, s.title, s.summary, s.projectDir, s.sourcePath]
      .filter(Boolean)
      .join(" "),
  );
}

export function buildSessionSearch(documents: string[]) {
  const index = new FlexSearch.Index({ tokenize: "full", resolution: 9 });
  documents.forEach((text, i) => index.add(i, text));
  const limit = documents.length;
  return (query: string) => index.search(query, { limit }) as number[];
}
