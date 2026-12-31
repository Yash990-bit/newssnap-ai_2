export type LanguageCode = "en" | "hi" | "ta" | "te" | "kn";

export interface NewsSnapItem {
  snap_id: string;
  article_id: string;
  title: string;
  summary: string;
  image_url: string | null;
  category: string;
  source: string;
  time_ago: string;
  also_reported_by?: string[];
  interaction_counts: {
    like: number;
    bookmark: number;
    share: number;
    comment: number;
  };
  is_breaking?: boolean;
}

export interface CategorySummary {
  slug: string;
  name: string;
  article_count: number;
}

export interface CommentItem {
  id: string;
  article_id: string;
  user_name: string;
  content: string;
  created_at: string | null;
}

export interface FeedResult {
  items: NewsSnapItem[];
  sourceMode: "live" | "editorial_edition";
  nextCursor: string | null;
  hasMore: boolean;
}
