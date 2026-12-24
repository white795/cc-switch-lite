import {
  buildSessionSearch,
  type SearchRequest,
  type SearchResponse,
} from "./sessionSearch";

let search: ReturnType<typeof buildSessionSearch>;
self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  if (data.documents) search = buildSessionSearch(data.documents);
  self.postMessage({
    query: data.query,
    matches: search(data.query),
  } satisfies SearchResponse);
};
