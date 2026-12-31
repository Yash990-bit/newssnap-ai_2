import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchLiveFeed, fetchRegisteredSources, searchLiveArticles } from "./api";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CommentIcon,
  DeckIcon,
  GlobeIcon,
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
  const [langMenuOpen, setLangMenuOpen] = useState<boolean>(false);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [slideDir, setSlideDir] = useState<"next" | "prev" | "fade">("fade");
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const langPickerRef = useRef<HTMLDivElement | null>(null);
  const spotlightInputRef = useRef<HTMLInputElement | null>(null);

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
    let bootRetryTimer: number | undefined;
    let pollTimer: number | undefined;

    const load = async (preserveIndex = false) => {
      if (debouncedQuery) {
        const liveMatches = await searchLiveArticles(debouncedQuery, language, category);
        if (cancelled) return;
        if (liveMatches) {
          setStories(liveMatches);
          setSourceMode("live");
          if (!preserveIndex) setActiveIndex(0);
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
        if (!preserveIndex) setActiveIndex(0);
        return;
      }

      if (!preserveIndex) {
        const fallbackStories = getEditionStories(language, category);
        setStories(fallbackStories);
        setSourceMode("editorial_edition");
        setActiveIndex(0);
      }

      const live = await fetchLiveFeed(language, category);
      if (cancelled) return;

      if (live && live.items.length > 0) {
        setStories(live.items);
        setSourceMode("live");
        if (!preserveIndex) setActiveIndex(0);
        return;
      }

      // If backend just booted and background RSS ingest is still running, retry shortly
      if (!preserveIndex) {
        bootRetryTimer = window.setTimeout(async () => {
          if (cancelled) return;
          const retryLive = await fetchLiveFeed(language, category);
          if (!cancelled && retryLive && retryLive.items.length > 0) {
            setStories(retryLive.items);
            setSourceMode("live");
            setActiveIndex(0);
          }
        }, 4500);
      }
    };

    void load(false);

    if (!debouncedQuery) {
      pollTimer = window.setInterval(() => {
        void load(true);
      }, 180_000);
    }

    return () => {
      cancelled = true;
      if (bootRetryTimer !== undefined) window.clearTimeout(bootRetryTimer);
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
    };
  }, [language, category, debouncedQuery]);

  useEffect(() => {
    if (!langMenuOpen) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (langPickerRef.current && !langPickerRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLangMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, [langMenuOpen]);

  const activeStory = stories[activeIndex] ?? stories[0] ?? null;

  const goPrev = useCallback(() => {
    setSlideDir("prev");
    setActiveIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const goNext = useCallback(() => {
    setSlideDir("next");
    setActiveIndex((prev) => Math.min(Math.max(stories.length - 1, 0), prev + 1));
  }, [stories.length]);

  useEffect(() => {
    if (!searchOpen) return undefined;
    const focusTimer = window.setTimeout(() => spotlightInputRef.current?.focus(), 20);
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", onEscape);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onEscape);
    };
  }, [searchOpen]);

  useEffect(() => {
    if (viewMode !== "deck" || modalStory || searchOpen) return undefined;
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
  }, [viewMode, modalStory, searchOpen, goNext, goPrev]);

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
        key={`${language}-${story.snap_id}`}
        className={`snap-card anim-${slideDir}`}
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

          <div className="search-wrap">
            <button
              type="button"
              className={`search-trigger${searchInput ? " has-query" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={searchOpen}
              onClick={() => setSearchOpen(true)}
            >
              <SearchIcon size={14} />
              <span className="search-trigger-text">
                {searchInput.trim() ? searchInput : copy.searchPlaceholder}
              </span>
            </button>
          </div>

          <div className="masthead-controls">
            <div className="lang-picker" ref={langPickerRef}>
              <button
                type="button"
                className="lang-trigger"
                aria-haspopup="menu"
                aria-expanded={langMenuOpen}
                aria-label="Select reading language"
                onClick={() => setLangMenuOpen((prev) => !prev)}
              >
                <GlobeIcon size={14} />
                <span>{LANGUAGES.find((l) => l.code === language)?.native ?? "EN"}</span>
                <ChevronDownIcon size={13} />
              </button>

              {langMenuOpen && (
                <div className="lang-menu" role="menu" aria-label="Available languages">
                  {LANGUAGES.map((lang) => {
                    const selected = language === lang.code;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="lang-option"
                        onClick={() => {
                          setSlideDir("fade");
                          setLanguage(lang.code);
                          setModalStory(null);
                          setLangMenuOpen(false);
                        }}
                      >
                        <span className="lang-option-meta">
                          <span>{lang.native}</span>
                          <span className="lang-option-sub">{lang.label}</span>
                        </span>
                        {selected && <CheckIcon size={14} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="segmented" role="group" aria-label="Reading layout">
              <span
                className="seg-thumb"
                aria-hidden="true"
                style={{
                  transform: viewMode === "broadsheet" ? "translateX(100%)" : "translateX(0%)",
                }}
              />
              <button
                type="button"
                className="seg-btn"
                aria-pressed={viewMode === "deck"}
                onClick={() => {
                  setSlideDir("fade");
                  setViewMode("deck");
                }}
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
                  onClick={() => {
                    setSlideDir("fade");
                    setCategory(slug);
                  }}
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
        ) : (
          <div className="view-viewport">
            <div className={`view-track${viewMode === "broadsheet" ? " is-broadsheet" : ""}`}>
              <div
                className={`view-pane${viewMode !== "deck" ? " is-inactive" : ""}`}
                aria-hidden={viewMode !== "deck"}
                {...(viewMode !== "deck" ? ({ inert: "" } as Record<string, unknown>) : {})}
              >
                {activeStory && (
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
                                onClick={() => {
                                  setSlideDir(idx >= activeIndex ? "next" : "prev");
                                  setActiveIndex(idx);
                                }}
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
                )}
              </div>

              <div
                className={`view-pane${viewMode !== "broadsheet" ? " is-inactive" : ""}`}
                aria-hidden={viewMode !== "broadsheet"}
                {...(viewMode !== "broadsheet" ? ({ inert: "" } as Record<string, unknown>) : {})}
              >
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
                                setSlideDir("fade");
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
              </div>
            </div>
          </div>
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

      {searchOpen && (
        <>
          <div className="search-backdrop" onClick={() => setSearchOpen(false)} aria-hidden="true" />
          <div
            className="search-spotlight"
            role="search"
            aria-label={copy.searchPlaceholder}
          >
            <div className="search-spotlight-head">
              <span className="search-spotlight-icon" aria-hidden="true">
                <SearchIcon size={16} />
              </span>
              <input
                ref={spotlightInputRef}
                type="search"
                className="search-spotlight-input"
                aria-label={copy.searchPlaceholder}
                placeholder={copy.searchPlaceholder}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setSearchOpen(false);
                  }
                }}
              />
              {searchInput && (
                <button
                  type="button"
                  className="seg-btn"
                  onClick={() => {
                    setSearchInput("");
                    spotlightInputRef.current?.focus();
                  }}
                >
                  {copy.resetFilters}
                </button>
              )}
              <button
                type="button"
                className="icon-circle-btn"
                aria-label={copy.close}
                onClick={() => setSearchOpen(false)}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            <div className="search-spotlight-results">
              {stories.length === 0 ? (
                <div style={{ padding: "14px 12px", fontSize: "13px", color: "var(--text-muted)" }}>
                  {copy.emptyTitle}
                </div>
              ) : (
                stories.slice(0, 6).map((item, idx) => (
                  <button
                    key={item.snap_id}
                    type="button"
                    className="search-result-btn"
                    onClick={() => {
                      setSlideDir("fade");
                      setActiveIndex(idx);
                      setViewMode("deck");
                      setSearchOpen(false);
                    }}
                  >
                    <span className="search-result-title">{item.title}</span>
                    <span className="search-result-meta">
                      {getCategoryLabel(item.category)} · {item.source}
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className="search-spotlight-foot">
              <span>{copy.upNext}</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <kbd className="keycap">Enter</kbd>
                <kbd className="keycap">Esc</kbd>
              </span>
            </div>
          </div>
        </>
      )}
    </>
  );
};

export default App;
