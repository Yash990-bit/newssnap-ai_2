import type { FeedResult, LanguageCode, NewsSnapItem } from "./types";

const RENDER_API_FALLBACK = "https://newssnap-ai-2.onrender.com";

export function getApiBase(): string {
  const configured =
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL;
  if (configured && configured.trim()) {
    return configured.trim().replace(/\/+$/, "");
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "";
    }
  }
  return RENDER_API_FALLBACK;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLiveFeed(
  language: LanguageCode,
  category?: string,
  cursor?: string | null
): Promise<FeedResult | null> {
  const base = getApiBase();
  const params = new URLSearchParams({ language, limit: "20" });
  if (category && category !== "all") {
    params.set("categories", category);
  }
  if (cursor) {
    params.set("cursor", cursor);
  }

  const data = await fetchJsonWithTimeout<{
    items?: Array<
      Omit<NewsSnapItem, "interaction_counts"> & {
        interaction_counts?: {
          like?: number;
          likes?: number;
          bookmark?: number;
          bookmarks?: number;
          share?: number;
          shares?: number;
          comment?: number;
          comments?: number;
        };
      }
    >;
    next_cursor?: string | null;
    has_more?: boolean;
  }>(`${base}/api/feed?${params.toString()}`);

  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    return null;
  }

  return {
    items: data.items.map((item) => ({
      ...item,
      interaction_counts: {
        like: item.interaction_counts?.likes ?? item.interaction_counts?.like ?? 0,
        bookmark: item.interaction_counts?.bookmarks ?? item.interaction_counts?.bookmark ?? 0,
        share: item.interaction_counts?.shares ?? item.interaction_counts?.share ?? 0,
        comment: item.interaction_counts?.comments ?? item.interaction_counts?.comment ?? 0,
      },
    })),
    sourceMode: "live",
    nextCursor: data.next_cursor ?? null,
    hasMore: Boolean(data.has_more),
  };
}

export async function searchLiveArticles(
  query: string,
  language: LanguageCode,
  category?: string
): Promise<NewsSnapItem[] | null> {
  const base = getApiBase();
  const params = new URLSearchParams({ q: query, language, limit: "20" });
  if (category && category !== "all") {
    params.set("category", category);
  }

  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      id?: string;
      snap_id?: string | null;
      article_id?: string;
      title?: string;
      summary?: string;
      image_url?: string | null;
      category?: string;
      source?: string;
      source_name?: string;
      time_ago?: string;
    }>;
  }>(`${base}/api/search?${params.toString()}`);

  if (!data || !Array.isArray(data.results) || data.results.length === 0) {
    return null;
  }

  return data.results.map((r, idx) => ({
    snap_id: r.snap_id ?? r.id ?? `search-${idx}`,
    article_id: r.article_id ?? r.id ?? `search-${idx}`,
    title: r.title ?? "Untitled story",
    summary: r.summary ?? "",
    image_url: r.image_url ?? null,
    category: (r.category ?? "national").toLowerCase(),
    source: r.source_name ?? r.source ?? "NewsSnap",
    time_ago: r.time_ago ?? "Recently",
    interaction_counts: { like: 0, bookmark: 0, share: 0, comment: 0 },
  }));
}

export async function fetchRegisteredSources(): Promise<string[]> {
  const base = getApiBase();
  const data = await fetchJsonWithTimeout<Array<{ name?: string }>>(`${base}/api/sources`, 3000);
  if (!Array.isArray(data)) return [];
  return data.map((s) => s.name).filter((n): n is string => Boolean(n));
}
