import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchLiveFeed, fetchRegisteredSources, searchLiveArticles } from "./api";
import {
  BookmarkIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CommentIcon,
  DeckIcon,
  HeartIcon,
  LayersIcon,
  MoonIcon,
  SearchIcon,
  ShareIcon,
  SunIcon,
} from "./components/Icons";
import {
  CATEGORY_ACCENTS,
  CATEGORY_SLUGS,
  LANGUAGES,
  UI_COPY,
  getEditionStories,
} from "./sampleEdition";
import type { LanguageCode, NewsSnapItem } from "./types";

type ViewMode = "deck" | "broadsheet";
type ThemeMode = "light" | "dark";

const THEME_KEY = "newssnap_web_theme";
const BOOKMARKS_KEY = "newssnap_web_bookmarks";
const LIKES_KEY = "newssnap_web_likes";

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function loadSavedIds(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

export const App: React.FC = () => {
  const [language, setLanguage] = useState<LanguageCode>("en");
  const [category, setCategory] = useState<string>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("deck");
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedQuery, setDebouncedQuery] = useState<string>("");
  const [stories, setStories] = useState<NewsSnapItem[]>(() => getEditionStories("en", "all"));
  const [sourceMode, setSourceMode] = useState<"live" | "editorial_edition">("editorial_edition");
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => loadSavedIds(LIKES_KEY));
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(() => loadSavedIds(BOOKMARKS_KEY));
  const [registeredSources, setRegisteredSources] = useState<string[]>([]);
  const [modalStory, setModalStory] = useState<NewsSnapItem | null>(null);
  const [shareCopied, setShareCopied] = useState<boolean>(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const copy = UI_COPY[language] ?? UI_COPY.en;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    void fetchRegisteredSources().then((list) => {
      if (list.length > 0) setRegisteredSources(list);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (debouncedQuery) {
        const liveMatches = await searchLiveArticles(debouncedQuery, language, category);
        if (cancelled) return;
        if (liveMatches) {
          setStories(liveMatches);
          setSourceMode("live");
          setActiveIndex(0);
          return;
        }
        const q = debouncedQuery.toLowerCase();
        const localMatches = getEditionStories(language, category).filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.source.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q)
        );
        setStories(localMatches);
        setSourceMode("editorial_edition");
        setActiveIndex(0);
        return;
      }

      const fallbackStories = getEditionStories(language, category);
      setStories(fallbackStories);
      setSourceMode("editorial_edition");
      setActiveIndex(0);

      const live = await fetchLiveFeed(language, category);
      if (!cancelled && live && live.items.length > 0) {
        setStories(live.items);
        setSourceMode("live");
        setActiveIndex(0);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [language, category, debouncedQuery]);

  const activeStory = stories[activeIndex] ?? stories[0] ?? null;

  const goPrev = useCallback(() => {
    setActiveIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((prev) => Math.min(Math.max(stories.length - 1, 0), prev + 1));
  }, [stories.length]);

  useEffect(() => {
    if (viewMode !== "deck" || modalStory) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, modalStory, goNext, goPrev]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modalStory && !dialog.open) {
      dialog.showModal();
    } else if (!modalStory && dialog.open) {
      dialog.close();
    }
  }, [modalStory]);

  const toggleLike = (id: string) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      window.localStorage.setItem(LIKES_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const toggleBookmark = (id: string) => {
    setBookmarkedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      window.localStorage.setItem(BOOKMARKS_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const handleShare = async (story: NewsSnapItem) => {
    const text = `${story.title} — ${story.source} via NewsSnap AI`;
    if (navigator.share) {
      try {
        await navigator.share({ title: story.title, text });
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Ignore clipboard permissions
    }
    setShareCopied(true);
    window.setTimeout(() => setShareCopied(false), 1800);
  };

  const breakingStory = useMemo(
    () => stories.find((s) => s.is_breaking) ?? null,
    [stories]
  );

  const renderCategoryColor = (cat: string) =>
    CATEGORY_ACCENTS[cat.toLowerCase()] ?? "var(--accent)";

  const getCategoryLabel = (slug: string) =>
    copy.categories[slug.toLowerCase()] ?? slug;

  const renderSnapCard = (story: NewsSnapItem) => {
    const isLiked = likedIds.has(story.article_id);
    const isSaved = bookmarkedIds.has(story.article_id);
    const likeCount = story.interaction_counts.like + (isLiked ? 1 : 0);
    const catColor = renderCategoryColor(story.category);

    return (
      <article
        className="snap-card"
        style={{ "--cat-color": catColor } as React.CSSProperties}
      >
        <div className="snap-hero">
          {story.image_url ? (
            <img src={story.image_url} alt={story.title} loading="eager" />
          ) : (
            <div className="snap-artwork">
              <div className="snap-artwork-meta">
                <span>{story.source}</span>
                <span>{story.time_ago}</span>
              </div>
              <div className="snap-artwork-glyph" aria-hidden="true">
                {getCategoryLabel(story.category).slice(0, 1).toUpperCase()}
              </div>
            </div>
          )}
        </div>

        <div className="snap-body">
          <div className="snap-meta-row">
            <span className="cat-pill">
              <span className="cat-dot" style={{ background: catColor }} aria-hidden="true" />
              <span>{getCategoryLabel(story.category)}</span>
            </span>
            <span className="mono">
              {story.source} · {story.time_ago}
            </span>
          </div>

          <h1 className="snap-title">{story.title}</h1>
          <p className="snap-summary">{story.summary}</p>

          {story.also_reported_by && story.also_reported_by.length > 0 && (
            <div className="cluster-bar">
              <span className="cluster-label">{copy.alsoCoveredBy}</span>
              {story.also_reported_by.map((outlet) => (
                <span key={outlet} className="cluster-source">
                  {outlet}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="snap-footer">
          <div className="action-group">
            <button
              type="button"
              className={`action-btn${isLiked ? " is-liked" : ""}`}
              aria-pressed={isLiked}
              onClick={() => toggleLike(story.article_id)}
            >
              <HeartIcon filled={isLiked} />
              <span className="mono">{likeCount}</span>
            </button>
            <button
              type="button"
              className={`action-btn${isSaved ? " is-saved" : ""}`}
              aria-pressed={isSaved}
              onClick={() => toggleBookmark(story.article_id)}
            >
              <BookmarkIcon filled={isSaved} />
              <span>{isSaved ? copy.saved : copy.save}</span>
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => setModalStory(story)}
            >
              <CommentIcon />
              <span>{copy.details}</span>
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => void handleShare(story)}
            >
              <ShareIcon />
              <span>{shareCopied ? copy.copied : copy.share}</span>
            </button>
          </div>

          <div className="action-group">
            <button
              type="button"
              aria-label={copy.prev}
              disabled={activeIndex <= 0}
              onClick={goPrev}
            >
              <ChevronUpIcon />
              <span>{copy.prev}</span>
            </button>
            <button
              type="button"
              aria-label={copy.next}
              disabled={activeIndex >= stories.length - 1}
              onClick={goNext}
            >
              <span>{copy.next}</span>
              <ChevronDownIcon />
            </button>
          </div>
        </div>
      </article>
    );
  };

  const todayWeekday = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        weekday: "long",
      }).format(new Date()),
    [language]
  );

  const todayDateLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date()),
    [language]
  );

  return (
    <>
      <header className="masthead">
        <div className="masthead-top">
          <div className="brand-lockup">
            <img src="/logo.png" alt="NewsSnap AI" className="brand-logo" width={28} height={28} />
            <span className="brand-name">
              NewsSnap <span className="brand-name-ai">AI</span>
            </span>
          </div>

          <div className={`search-wrap${searchInput ? " has-value" : ""}`}>
            <span className="search-icon search-icon-left" aria-hidden="true">
              <SearchIcon size={14} />
            </span>
            <input
              type="search"
              className="search-input"
              aria-label={copy.searchPlaceholder}
              placeholder=" "
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
            <span className="search-center-hint" aria-hidden="true">
              <SearchIcon size={14} />
              <span>{copy.searchPlaceholder}</span>
            </span>
          </div>

          <div className="masthead-controls">
            <select
              className="lang-select"
              aria-label="Select reading language"
              value={language}
              onChange={(e) => {
                setLanguage(e.target.value as LanguageCode);
                setModalStory(null);
              }}
            >
              {LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.native} · {lang.label}
                </option>
              ))}
            </select>

            <div className="segmented" role="group" aria-label="Reading layout">
              <button
                type="button"
                className="seg-btn"
                aria-pressed={viewMode === "deck"}
                onClick={() => setViewMode("deck")}
              >
                <DeckIcon size={14} />
                <span>{copy.deckLabel}</span>
              </button>
              <button
                type="button"
                className="seg-btn"
                aria-pressed={viewMode === "broadsheet"}
                onClick={() => setViewMode("broadsheet")}
              >
                <LayersIcon size={14} />
                <span>{copy.broadsheetLabel}</span>
              </button>
            </div>

            <button
              type="button"
              className="icon-circle-btn"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
            >
              {theme === "light" ? <MoonIcon size={15} /> : <SunIcon size={15} />}
            </button>
          </div>
        </div>

        <nav className="category-strip" aria-label="News categories">
          <div className="category-strip-inner">
            <div className="edition-meta">
              <span className="edition-pill">60w</span>
              <div className="edition-date">
                <span className="edition-day">{todayWeekday}</span>
                <span className="edition-sub">{todayDateLabel}</span>
              </div>
            </div>

            <div className="category-list" role="group" aria-label="Filter by category">
              {CATEGORY_SLUGS.map((slug) => (
                <button
                  key={slug}
                  type="button"
                  className="cat-chip"
                  aria-pressed={category === slug}
                  onClick={() => setCategory(slug)}
                >
                  {getCategoryLabel(slug)}
                </button>
              ))}
            </div>

            <span className="edition-live-tag">
              {sourceMode === "live" ? copy.editionBadgeLive : copy.editionBadgeSample}
            </span>
          </div>
        </nav>
      </header>

      <main className="reader-main">
        {breakingStory && (
          <div className="breaking-strip">
            <span className="breaking-tag">
              <span className="breaking-dot" aria-hidden="true" />
              {copy.breakingLabel}
            </span>
            <span style={{ flex: "1 1 280px", fontSize: "14px", fontWeight: 500 }}>
              {breakingStory.title}
            </span>
            <button
              type="button"
              onClick={() => {
                const idx = stories.findIndex((s) => s.snap_id === breakingStory.snap_id);
                if (idx >= 0) setActiveIndex(idx);
                setViewMode("deck");
              }}
            >
              {copy.openSnap}
            </button>
          </div>
        )}

        {stories.length === 0 ? (
          <section className="rail-card" style={{ maxInlineSize: "520px", margin: "40px auto" }}>
            <h2 style={{ margin: 0, fontFamily: "var(--font-serif)", fontSize: "22px" }}>
              {copy.emptyTitle}
            </h2>
            <p style={{ margin: 0, color: "var(--text-secondary)" }}>
              {copy.emptyBody}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setCategory("all");
              }}
            >
              {copy.resetFilters}
            </button>
          </section>
        ) : viewMode === "deck" && activeStory ? (
          <section className="deck-layout" aria-label="Snap deck reader">
            {renderSnapCard(activeStory)}

            <aside className="deck-rail" aria-label="Edition queue">
              <div className="rail-card">
                <div className="rail-head">
                  <span>{copy.upNext}</span>
                  <span className="mono" style={{ color: "var(--text-muted)" }}>
                    {activeIndex + 1} / {stories.length}
                  </span>
                </div>

                <ul className="queue-list">
                  {stories.map((item, idx) => (
                    <li key={item.snap_id}>
                      <button
                        type="button"
                        className="queue-btn"
                        aria-current={idx === activeIndex ? "true" : undefined}
                        onClick={() => setActiveIndex(idx)}
                      >
                        <span className="mono" style={{ color: "var(--text-muted)" }}>
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="queue-title">{item.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingTop: "8px",
                    borderTop: "1px solid var(--hairline)",
                    fontSize: "12px",
                    color: "var(--text-muted)",
                  }}
                >
                  <span>{copy.navigateSnaps}</span>
                  <span style={{ display: "inline-flex", gap: "4px" }}>
                    <kbd className="keycap">↑</kbd>
                    <kbd className="keycap">↓</kbd>
                  </span>
                </div>
              </div>

              {registeredSources.length > 0 && (
                <div className="rail-card">
                  <div className="rail-head">
                    <span>{copy.connectedSources}</span>
                    <span className="mono" style={{ color: "var(--text-muted)" }}>
                      {registeredSources.length}
                    </span>
                  </div>
                  <div className="cluster-bar" style={{ paddingTop: 0 }}>
                    {registeredSources.map((src) => (
                      <span key={src} className="cluster-source">
                        {src}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </section>
        ) : (
          <section className="broadsheet-layout" aria-label="Broadsheet edition">
            <div className="story-grid">
              {stories.map((story, idx) => {
                const catColor = renderCategoryColor(story.category);
                return (
                  <article
                    key={story.snap_id}
                    className={`grid-card${idx === 0 ? " is-lead" : ""}`}
                  >
                    <div className="snap-meta-row">
                      <span className="cat-pill">
                        <span className="cat-dot" style={{ background: catColor }} aria-hidden="true" />
                        <span>{getCategoryLabel(story.category)}</span>
                      </span>
                      <span className="mono">
                        {story.source} · {story.time_ago}
                      </span>
                    </div>
                    <h2>{story.title}</h2>
                    <p>{story.summary}</p>
                    <div className="action-group" style={{ marginTop: "auto" }}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveIndex(idx);
                          setViewMode("deck");
                        }}
                      >
                        {copy.readInDeck}
                      </button>
                      <button type="button" onClick={() => setModalStory(story)}>
                        {copy.details}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <aside className="deck-rail" aria-label="Reading summary">
              <div className="rail-card">
                <div className="rail-head">
                  <span>{copy.savedSnaps}</span>
                  <span className="mono">{bookmarkedIds.size}</span>
                </div>
                <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)" }}>
                  {copy.savedNote}
                </p>
              </div>
              {registeredSources.length > 0 && (
                <div className="rail-card">
                  <div className="rail-head">
                    <span>{copy.connectedSources}</span>
                    <span className="mono">{registeredSources.length}</span>
                  </div>
                  <div className="cluster-bar" style={{ paddingTop: 0 }}>
                    {registeredSources.map((src) => (
                      <span key={src} className="cluster-source">
                        {src}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </section>
        )}
      </main>

      <dialog
        ref={dialogRef}
        className="story-dialog"
        {...({ closedby: "any" } as Record<string, unknown>)}
        aria-labelledby="story-dialog-title"
        onClose={() => setModalStory(null)}
      >
        {modalStory && (
          <div className="dialog-inner">
            <div className="dialog-head">
              <div>
                <span className="cat-pill" style={{ marginBottom: "8px" }}>
                  <span
                    className="cat-dot"
                    style={{ background: renderCategoryColor(modalStory.category) }}
                    aria-hidden="true"
                  />
                  <span>{getCategoryLabel(modalStory.category)}</span>
                  <span className="mono" style={{ color: "var(--text-muted)" }}>
                    · {modalStory.source} · {modalStory.time_ago}
                  </span>
                </span>
                <h1 id="story-dialog-title">{modalStory.title}</h1>
              </div>
              <button
                type="button"
                aria-label={copy.close}
                onClick={() => setModalStory(null)}
              >
                <CloseIcon />
              </button>
            </div>

            <p className="snap-summary">{modalStory.summary}</p>

            {modalStory.also_reported_by && modalStory.also_reported_by.length > 0 && (
              <div className="cluster-bar">
                <span className="cluster-label">{copy.alsoCoveredBy}</span>
                <span className="cluster-source">{modalStory.source}</span>
                {modalStory.also_reported_by.map((outlet) => (
                  <span key={outlet} className="cluster-source">
                    {outlet}
                  </span>
                ))}
              </div>
            )}

            <div className="action-group" style={{ justifyContent: "space-between", paddingTop: "8px" }}>
              <div className="action-group">
                <button type="button" onClick={() => toggleLike(modalStory.article_id)}>
                  <HeartIcon filled={likedIds.has(modalStory.article_id)} />
                  <span>{likedIds.has(modalStory.article_id) ? copy.liked : copy.like}</span>
                </button>
                <button type="button" onClick={() => toggleBookmark(modalStory.article_id)}>
                  <BookmarkIcon filled={bookmarkedIds.has(modalStory.article_id)} />
                  <span>{bookmarkedIds.has(modalStory.article_id) ? copy.saved : copy.save}</span>
                </button>
              </div>
              <button type="button" onClick={() => setModalStory(null)}>
                {copy.close}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
};

export default App;
