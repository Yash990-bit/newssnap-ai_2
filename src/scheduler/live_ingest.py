"""NewsSnap AI - Lightweight Live RSS + Groq Snap Ingestion Pipeline.

Designed for 512MB production hosts (Render/Railway) and local live previews:
- Fetches real headlines and lead content via fast async HTTP + RSS (no Chromium/PyTorch)
- Enriches short RSS items via StaticScraper where needed
- Summarizes articles via Groq LLM (with clean extractive fallback if rate-limited)
- Generates Snap and multilingual SnapTranslation rows (hi, ta, te, kn) in one JSON pass
- Invalidates content caches and updates pipeline health metrics
"""

from __future__ import annotations

import asyncio
import html
import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import feedparser
import groq
import httpx
from bs4 import BeautifulSoup
from sqlalchemy.orm import Session

import src.config.database as database_cfg
from src.agents.summarizer_agent import SummarizerAgent
from src.config.settings import Category as CategoryEnum
from src.config.settings import Language, ScrapeType, settings
from src.models.article import Article
from src.models.category import Category
from src.models.snap import Snap, SnapTranslation
from src.models.source import Source
from src.scheduler.scrape_pipeline import pipeline_instance
from src.scrapers.static_scraper import StaticScraper
from src.utils.cache import invalidate_all_content_caches
from src.utils.language_utils import validate_script
from src.utils.text_utils import extract_text, normalize_whitespace

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class LiveRSSFeed:
    """Verified public RSS feed descriptor paired with its canonical publisher slug."""

    source_slug: str
    source_name: str
    base_url: str
    feed_url: str
    default_category: str = "national"
    language: str = "en"


LIVE_RSS_FEEDS: Tuple[LiveRSSFeed, ...] = (
    LiveRSSFeed(
        source_slug="thehindu",
        source_name="The Hindu",
        base_url="https://www.thehindu.com",
        feed_url="https://www.thehindu.com/feeder/default.rss",
        default_category="national",
    ),
    LiveRSSFeed(
        source_slug="ndtv",
        source_name="NDTV",
        base_url="https://www.ndtv.com",
        feed_url="https://feeds.feedburner.com/ndtvnews-top-stories",
        default_category="national",
    ),
    LiveRSSFeed(
        source_slug="timesofindia",
        source_name="Times of India",
        base_url="https://timesofindia.indiatimes.com",
        feed_url="https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
        default_category="national",
    ),
    LiveRSSFeed(
        source_slug="indianexpress",
        source_name="Indian Express",
        base_url="https://indianexpress.com",
        feed_url="https://indianexpress.com/feed/",
        default_category="national",
    ),
    LiveRSSFeed(
        source_slug="mint",
        source_name="Mint",
        base_url="https://www.livemint.com",
        feed_url="https://www.livemint.com/rss/news",
        default_category="business",
    ),
    LiveRSSFeed(
        source_slug="timesofindia",
        source_name="Times of India",
        base_url="https://timesofindia.indiatimes.com",
        feed_url="https://timesofindia.indiatimes.com/rssfeeds/66949542.cms",
        default_category="technology",
    ),
    LiveRSSFeed(
        source_slug="timesofindia",
        source_name="Times of India",
        base_url="https://timesofindia.indiatimes.com",
        feed_url="https://timesofindia.indiatimes.com/rssfeeds/4719148.cms",
        default_category="sports",
    ),
    LiveRSSFeed(
        source_slug="ndtv",
        source_name="NDTV",
        base_url="https://www.ndtv.com",
        feed_url="https://feeds.feedburner.com/ndtvnews-world-news",
        default_category="international",
    ),
)

_VALID_CATEGORY_SLUGS = {c.value for c in CategoryEnum}

_TAG_TO_CATEGORY: Dict[str, str] = {
    "india": "national",
    "national": "national",
    "world": "international",
    "international": "international",
    "politics": "politics",
    "elections": "politics",
    "parliament": "politics",
    "business": "business",
    "economy": "finance",
    "markets": "finance",
    "market": "finance",
    "finance": "finance",
    "banking": "finance",
    "tech": "technology",
    "technology": "technology",
    "ai": "technology",
    "science": "science",
    "space": "science",
    "sports": "sports",
    "cricket": "sports",
    "football": "sports",
    "entertainment": "entertainment",
    "movies": "entertainment",
    "cinema": "entertainment",
    "bollywood": "entertainment",
    "health": "health",
    "education": "education",
    "environment": "environment",
    "climate": "environment",
    "auto": "automobile",
    "automobile": "automobile",
    "opinion": "opinion",
    "editorial": "opinion",
    "defence": "defence",
    "crime": "crime",
    "lifestyle": "lifestyle",
    "jobs": "jobs",
    "real estate": "real_estate",
}

_KEYWORD_CATEGORY_RULES: Tuple[Tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b(cricket|ipl|bcci|kohli|rohit|test match|fifa|olympic|badminton|tennis|hockey)\b", re.I), "sports"),
    (
        re.compile(r"\b(rbi|sensex|nifty|rupee|sebi|stock market|repo rate|inflation|gdp|mutual fund)\b", re.I),
        "finance",
    ),
    (
        re.compile(
            r"\b(ai|artificial intelligence|openai|google|apple|microsoft|smartphone|cyber|chip|semiconductor|startup)\b",
            re.I,
        ),
        "technology",
    ),
    (re.compile(r"\b(isro|nasa|spacecraft|rocket|orbit|quantum|researchers|climate|moon|mars)\b", re.I), "science"),
    (
        re.compile(r"\b(parliament|lok sabha|rajya sabha|election|bjp|congress|minister|assembly|poll)\b", re.I),
        "politics",
    ),
    (re.compile(r"\b(bollywood|film|movie|netflix|box office|actor|trailer|oscars)\b", re.I), "entertainment"),
    (re.compile(r"\b(army|navy|air force|drdo|missile|defence|border)\b", re.I), "defence"),
    (re.compile(r"\b(hospital|vaccine|who|medical|aiims|health|disease)\b", re.I), "health"),
    (re.compile(r"\b(supreme court|high court|police|arrest|scam|fraud|ed|cbi)\b", re.I), "crime"),
    (
        re.compile(r"\b(trump|biden|ukraine|russia|china|gaza|israel|un|white house|europe|beijing)\b", re.I),
        "international",
    ),
)

_ingest_lock = asyncio.Lock()
_last_ingest_ts: float = 0.0

_REQUEST_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; NewsSnapBot/1.0; +https://newssnap-ai-2.onrender.com)",
    "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
}


def _has_valid_groq_key() -> bool:
    key = (settings.GROQ_API_KEY or "").strip()
    return bool(key and "your_groq_api_key" not in key and len(key) > 15)


def _clean_text(raw: str) -> str:
    if not raw:
        return ""
    unescaped = html.unescape(raw)
    if "<" in unescaped and ">" in unescaped:
        return normalize_whitespace(extract_text(unescaped))
    return normalize_whitespace(unescaped)


def _extract_entry_image(entry: Any, raw_html: str = "") -> Optional[str]:
    if getattr(entry, "media_content", None):
        for media in entry.media_content:
            url = media.get("url")
            if url and isinstance(url, str) and url.startswith("http"):
                return url
    if getattr(entry, "media_thumbnail", None):
        for thumb in entry.media_thumbnail:
            url = thumb.get("url")
            if url and isinstance(url, str) and url.startswith("http"):
                return url
    if getattr(entry, "links", None):
        for item in entry.links:
            if item.get("rel") == "enclosure" and str(item.get("type", "")).startswith("image/"):
                href = item.get("href")
                if href and isinstance(href, str) and href.startswith("http"):
                    return href
    if raw_html and "<img" in raw_html:
        soup = BeautifulSoup(raw_html, "html.parser")
        img = soup.find("img", src=True)
        if img:
            src = str(img["src"]).strip()
            if src.startswith("http") and "pixel" not in src.lower():
                return src
    return None


def _infer_category_slug(title: str, body: str, entry: Any, default_slug: str) -> str:
    if hasattr(entry, "tags") and entry.tags:
        for tag in entry.tags:
            term = str(tag.get("term", "")).strip().lower()
            if term in _VALID_CATEGORY_SLUGS:
                return term
            if term in _TAG_TO_CATEGORY:
                return _TAG_TO_CATEGORY[term]
            tokens = {tok for tok in re.split(r"[^a-z0-9]+", term) if tok}
            for key, mapped in _TAG_TO_CATEGORY.items():
                if key in tokens:
                    return mapped

    combined = f"{title} {body[:300]}"
    for pattern, slug in _KEYWORD_CATEGORY_RULES:
        if pattern.search(combined):
            return slug

    return default_slug if default_slug in _VALID_CATEGORY_SLUGS else "national"


def _parse_publish_time(entry: Any) -> datetime:
    if getattr(entry, "published_parsed", None):
        try:
            return datetime.fromtimestamp(time.mktime(entry.published_parsed), tz=timezone.utc).replace(tzinfo=None)
        except Exception:
            pass
    if getattr(entry, "updated_parsed", None):
        try:
            return datetime.fromtimestamp(time.mktime(entry.updated_parsed), tz=timezone.utc).replace(tzinfo=None)
        except Exception:
            pass
    return datetime.utcnow()


def _extractive_digest(title: str, body: str) -> str:
    """Create a clean 45-75 word fallback summary when Groq is unavailable or rate-limited."""
    cleaned = normalize_whitespace(body)
    clean_title = normalize_whitespace(title)
    if not cleaned:
        return clean_title
    if cleaned.lower() == clean_title.lower():
        return clean_title
    if len(cleaned.split()) < 12:
        if cleaned.lower().startswith(clean_title.lower()[:30]):
            return cleaned
        return normalize_whitespace(f"{clean_title}. {cleaned}")

    words = cleaned.split()
    if len(words) <= 75:
        return cleaned
    excerpt = " ".join(words[:70]).rstrip(",;:")
    if not excerpt.endswith((".", "!", "?")):
        excerpt += "."
    return excerpt


def _summarize_with_groq(
    summarizer: Optional[SummarizerAgent],
    title: str,
    body: str,
    category: str,
    source_name: str,
) -> str:
    if summarizer is not None and len(body.split()) >= 15:
        try:
            result = summarizer.summarize(body=body, category=category, source=source_name, title=title)
            if result.summary and len(result.summary.split()) >= 10:
                return result.summary.strip()
        except Exception as exc:
            logger.debug("Groq summarization fallback for '%s': %s", title[:50], exc)
    return _extractive_digest(title, body)


_RESOLVED_GROQ_MODEL: Optional[str] = None
_PREFERRED_GROQ_MODELS: Tuple[str, ...] = (
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "allam-2-7b",
)


def _resolve_active_groq_model() -> str:
    """Resolve an active Groq chat model for the configured API key, falling back cleanly."""
    global _RESOLVED_GROQ_MODEL
    if _RESOLVED_GROQ_MODEL:
        return _RESOLVED_GROQ_MODEL

    configured = (settings.GROQ_MODEL or "").strip()
    if not _has_valid_groq_key():
        return configured or "openai/gpt-oss-20b"

    try:
        client = groq.Groq(api_key=settings.GROQ_API_KEY)
        available = {m.id for m in (client.models.list().data or []) if getattr(m, "id", None)}
        if configured and configured in available:
            _RESOLVED_GROQ_MODEL = configured
            return _RESOLVED_GROQ_MODEL
        for candidate in _PREFERRED_GROQ_MODELS:
            if candidate in available:
                logger.info("Groq model '%s' unavailable; using active model '%s'.", configured, candidate)
                _RESOLVED_GROQ_MODEL = candidate
                return _RESOLVED_GROQ_MODEL
    except Exception as exc:
        logger.debug("Groq model resolution skipped: %s", exc)

    return configured or "openai/gpt-oss-20b"


def _parse_json_object(raw: str) -> Dict[str, Any]:
    """Parse a JSON object cleanly even if surrounded by markdown fences or prose."""
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return {}
        try:
            parsed = json.loads(match.group(0))
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}


def _translate_summary_batch_groq(summary_en: str) -> Dict[str, str]:
    """Translate an English news snap into Hindi, Tamil, Telugu, and Kannada in one JSON call."""
    if not _has_valid_groq_key() or not summary_en.strip():
        return {}

    prompt = (
        "Translate this Indian news summary into Hindi (hi), Tamil (ta), Telugu (te), and "
        "Kannada (kn) using native scripts cleanly. Return ONLY a raw JSON object with keys "
        "hi, ta, te, kn.\n\n"
        f"Summary:\n{summary_en}"
    )

    try:
        client = groq.Groq(api_key=settings.GROQ_API_KEY, max_retries=0)
        active_model = _resolve_active_groq_model()
        kwargs: Dict[str, Any] = {
            "model": active_model,
            "messages": [
                {"role": "system", "content": "Output valid JSON only with keys hi, ta, te, kn."},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.2,
            "max_tokens": 1100,
        }
        if "gpt-oss" in active_model or "qwen" in active_model:
            kwargs["reasoning_effort"] = "low"
        response = client.chat.completions.create(**kwargs)
        parsed = _parse_json_object(response.choices[0].message.content or "")
        validated: Dict[str, str] = {}
        for lang in ("hi", "ta", "te", "kn"):
            candidate = str(parsed.get(lang, "")).strip()
            if candidate and validate_script(candidate, lang, min_ratio=0.15):
                validated[lang] = candidate
        return validated
    except Exception as exc:
        logger.debug("Multilingual batch translation skipped: %s", exc)
        return {}


def _generate_snap_bundle_groq(
    title: str,
    body: str,
    category: str,
) -> Tuple[Optional[str], Dict[str, str]]:
    """Generate both the 60-word English snap summary and 4 Indic translations in ONE Groq call."""
    if not _has_valid_groq_key() or len(body.split()) < 15:
        return None, {}

    prompt = (
        f"Category: {category}\n"
        f"Headline: {title}\n"
        f"Article: {normalize_whitespace(body)[:1200]}\n\n"
        "Write one factual, crisp 55-75 word English news summary, and accurately translate that "
        "summary into Hindi (hi), Tamil (ta), Telugu (te), and Kannada (kn) using each language's "
        "native script cleanly. Output ONLY valid JSON with keys: en, hi, ta, te, kn."
    )

    try:
        client = groq.Groq(api_key=settings.GROQ_API_KEY, max_retries=0)
        active_model = _resolve_active_groq_model()
        kwargs: Dict[str, Any] = {
            "model": active_model,
            "messages": [
                {
                    "role": "system",
                    "content": "You are a concise multilingual Indian newsroom editor. Reply with one valid JSON object only.",
                },
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.25,
            "max_tokens": 1100,
        }
        if "gpt-oss" in active_model or "qwen" in active_model:
            kwargs["reasoning_effort"] = "low"
        response = client.chat.completions.create(**kwargs)
        parsed = _parse_json_object(response.choices[0].message.content or "")
        en_summary = normalize_whitespace(str(parsed.get("en", "")))
        if len(en_summary.split()) < 12:
            return None, {}

        translations: Dict[str, str] = {}
        for lang in ("hi", "ta", "te", "kn"):
            candidate = normalize_whitespace(str(parsed.get(lang, "")))
            if candidate and validate_script(candidate, lang, min_ratio=0.15):
                translations[lang] = candidate
        return en_summary, translations
    except Exception as exc:
        logger.debug("Single-call Groq bundle failed for '%s': %s", title[:50], exc)
        return None, {}


def _get_or_create_category(db: Session, category_slug: str) -> Category:
    cat = db.query(Category).filter(Category.slug == category_slug).first()
    if not cat:
        cat = Category(
            slug=category_slug,
            name=category_slug.replace("_", " ").title(),
            is_active=True,
        )
        db.add(cat)
        db.flush()
    return cat


def _get_or_create_source(db: Session, feed: LiveRSSFeed) -> Source:
    src = db.query(Source).filter(Source.slug == feed.source_slug).first()
    if not src:
        src = db.query(Source).filter(Source.name == feed.source_name).first()
    if not src:
        src = Source(
            slug=feed.source_slug,
            name=feed.source_name,
            base_url=feed.base_url,
            article_list_url=feed.feed_url,
            language=Language(feed.language),
            scrape_type=ScrapeType.RSS,
            is_active=True,
            is_healthy=True,
        )
        db.add(src)
        db.flush()
    return src


async def _fetch_feed_entries(
    client: httpx.AsyncClient,
    feed: LiveRSSFeed,
    max_per_feed: int = 3,
) -> Tuple[LiveRSSFeed, List[Dict[str, Any]], Optional[str]]:
    try:
        resp = await client.get(feed.feed_url, headers=_REQUEST_HEADERS)
        resp.raise_for_status()
        parsed = feedparser.parse(resp.text)
        entries: List[Dict[str, Any]] = []
        for entry in parsed.entries[: max_per_feed * 2]:
            title = _clean_text(str(entry.get("title", "")))
            link = str(entry.get("link", "")).strip()
            if not title or not link:
                continue

            raw_content = ""
            if getattr(entry, "content", None):
                raw_content = str(entry.content[0].value)
            elif entry.get("summary"):
                raw_content = str(entry.summary)
            elif entry.get("description"):
                raw_content = str(entry.description)

            cleaned_summary = _clean_text(raw_content)
            image_url = _extract_entry_image(entry, raw_content)
            author = _clean_text(str(entry.get("author") or entry.get("creator") or "")) or None
            pub_time = _parse_publish_time(entry)
            cat_slug = _infer_category_slug(title, cleaned_summary, entry, feed.default_category)

            entries.append(
                {
                    "title": title,
                    "link": link,
                    "body": cleaned_summary or title,
                    "image_url": image_url,
                    "author": author,
                    "publish_time": pub_time,
                    "category_slug": cat_slug,
                    "source_slug": feed.source_slug,
                    "feed": feed,
                }
            )
            if len(entries) >= max_per_feed:
                break
        return feed, entries, None
    except Exception as exc:
        return feed, [], str(exc)


async def _enrich_article_body(static_scraper: StaticScraper, item: Dict[str, Any]) -> None:
    if len(item["body"]) >= 260 and item["image_url"]:
        return
    try:
        data = await asyncio.wait_for(
            static_scraper.fetch_article(item["link"], max_retries=1),
            timeout=7.0,
        )
        fetched_body = normalize_whitespace(data.get("body") or "")
        if len(fetched_body) > len(item["body"]):
            item["body"] = fetched_body
        if not item["image_url"] and data.get("image_url"):
            item["image_url"] = data["image_url"]
    except Exception:
        pass


def _generate_summary_and_translations(
    title: str,
    body: str,
    category: str,
    source_name: str,
    language_code: str,
    summarizer: Optional[SummarizerAgent],
    translate: bool = True,
    use_combined_groq: bool = False,
) -> Tuple[Optional[str], Dict[str, str]]:
    """Pure network/compute step: generate English snap summary and optional Indic translations."""
    summary_text = ""
    translations: Dict[str, str] = {}
    is_english = language_code == Language.ENGLISH.value

    if use_combined_groq and translate and is_english:
        bundle_summary, bundle_translations = _generate_snap_bundle_groq(
            title=title,
            body=body,
            category=category,
        )
        if bundle_summary:
            summary_text = bundle_summary
            translations = bundle_translations

    if not summary_text:
        summary_text = _summarize_with_groq(
            summarizer=summarizer,
            title=title,
            body=body,
            category=category,
            source_name=source_name,
        )
        if not summary_text:
            return None, {}
        if translate and is_english:
            translations = _translate_summary_batch_groq(summary_text)

    return summary_text, translations


def _persist_snap_bundle(
    db: Session,
    article_id: Any,
    language: Optional[Language],
    image_url: Optional[str],
    summary_text: str,
    translations: Dict[str, str],
) -> Optional[Snap]:
    existing_snap = db.query(Snap).filter(Snap.article_id == article_id).first()
    if existing_snap:
        return existing_snap

    snap = Snap(
        article_id=article_id,
        language=language or Language.ENGLISH,
        summary=summary_text,
        image_url=image_url,
    )
    db.add(snap)
    db.flush()

    for lang_code, translated_summary in translations.items():
        try:
            db.add(
                SnapTranslation(
                    snap_id=snap.id,
                    language=Language(lang_code),
                    summary=translated_summary,
                )
            )
        except ValueError:
            continue
    return snap


def create_snap_and_translations_for_article(
    db: Session,
    article: Article,
    summarizer: Optional[SummarizerAgent],
    translate: bool = True,
    use_combined_groq: bool = False,
) -> Optional[Snap]:
    """Create a Snap and multilingual SnapTranslation rows for an Article if missing."""
    existing_snap = db.query(Snap).filter(Snap.article_id == article.id).first()
    if existing_snap:
        return existing_snap

    cat_slug = article.category.slug if article.category else "national"
    src_name = article.source.name if article.source else "NewsSnap"
    lang_code = article.language.value if article.language else Language.ENGLISH.value

    summary_text, translations = _generate_summary_and_translations(
        title=article.title,
        body=article.body,
        category=cat_slug,
        source_name=src_name,
        language_code=lang_code,
        summarizer=summarizer,
        translate=translate,
        use_combined_groq=use_combined_groq,
    )
    if not summary_text:
        return None

    return _persist_snap_bundle(
        db=db,
        article_id=article.id,
        language=article.language,
        image_url=article.image_url,
        summary_text=summary_text,
        translations=translations,
    )


async def run_live_rss_ingest(
    db: Optional[Session] = None,
    max_articles: int = 12,
    translate_snaps: bool = True,
    min_interval_seconds: float = 0.0,
) -> Dict[str, Any]:
    """Fetch fresh real Indian news via RSS, summarize with Groq, and store Snaps."""
    global _last_ingest_ts

    now_mono = time.monotonic()
    if min_interval_seconds > 0 and (now_mono - _last_ingest_ts) < min_interval_seconds:
        return {"status": "skipped_recent", "inserted_articles": 0, "created_snaps": 0}

    async with _ingest_lock:
        if min_interval_seconds > 0 and (time.monotonic() - _last_ingest_ts) < min_interval_seconds:
            return {"status": "skipped_recent", "inserted_articles": 0, "created_snaps": 0}

        started = time.perf_counter()
        owns_session = False
        session = db
        if session is None:
            session = database_cfg.SessionLocal()
            owns_session = True

        inserted_articles: List[Article] = []
        created_snaps = 0
        feed_errors: List[Dict[str, str]] = []

        try:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                feed_results = await asyncio.gather(
                    *[_fetch_feed_entries(client, f, max_per_feed=3) for f in LIVE_RSS_FEEDS]
                )

            candidates: List[Dict[str, Any]] = []
            seen_urls: set[str] = set()
            seen_titles: set[str] = set()
            per_source_counts: Dict[str, int] = {}

            # Record feed errors and interleave entries round-robin across feeds for source/category diversity
            feed_queues: List[List[Dict[str, Any]]] = []
            for feed, entries, err in feed_results:
                if err:
                    feed_errors.append({"source": feed.source_slug, "feed_url": feed.feed_url, "error": err})
                    pipeline_instance.record_failure(feed.source_slug, err, stage="rss_fetch")
                    continue
                feed_queues.append(entries)

            max_queue_len = max((len(q) for q in feed_queues), default=0)
            for idx in range(max_queue_len):
                for queue in feed_queues:
                    if idx >= len(queue):
                        continue
                    item = queue[idx]
                    norm_title = item["title"].strip().lower()
                    if item["link"] in seen_urls or norm_title in seen_titles:
                        continue
                    seen_urls.add(item["link"])
                    seen_titles.add(norm_title)
                    candidates.append(item)

            # Filter out URLs/titles already in database
            fresh_candidates: List[Dict[str, Any]] = []
            for item in candidates:
                exists_url = session.query(Article.id).filter(Article.source_url == item["link"]).first()
                if exists_url:
                    continue
                exists_title = session.query(Article.id).filter(Article.title == item["title"]).first()
                if exists_title:
                    continue
                fresh_candidates.append(item)
                if len(fresh_candidates) >= max_articles:
                    break

            # Concurrently enrich short RSS descriptions (bounded)
            if fresh_candidates:
                static_scraper = StaticScraper()
                await asyncio.gather(*[_enrich_article_body(static_scraper, item) for item in fresh_candidates])

            for item in fresh_candidates:
                feed: LiveRSSFeed = item["feed"]
                db_source = _get_or_create_source(session, feed)
                db_cat = _get_or_create_category(session, item["category_slug"])

                art = Article(
                    title=item["title"],
                    body=item["body"],
                    source_id=db_source.id,
                    category_id=db_cat.id,
                    language=Language(feed.language),
                    source_url=item["link"],
                    image_url=item["image_url"],
                    publish_time=item["publish_time"],
                    author=item["author"],
                    is_duplicate=False,
                )
                art.source = db_source
                art.category = db_cat
                session.add(art)
                inserted_articles.append(art)
                per_source_counts[feed.source_slug] = per_source_counts.get(feed.source_slug, 0) + 1

            # Persist inserted articles first so concurrent reader requests see consistent rows
            session.commit()

            # Summarize and translate inside a worker thread WITHOUT sharing SQLAlchemy session
            groq_enabled = _has_valid_groq_key()
            active_model = await asyncio.to_thread(_resolve_active_groq_model) if groq_enabled else settings.GROQ_MODEL
            summarizer = (
                SummarizerAgent(
                    groq_api_key=settings.GROQ_API_KEY,
                    model=active_model,
                    min_words=55,
                    max_words=80,
                    max_retries=0,
                )
                if groq_enabled
                else None
            )

            unsnapped_existing = (
                session.query(Article)
                .filter(Article.is_duplicate.is_(False), ~Article.snaps.any())
                .order_by(Article.publish_time.desc())
                .limit(4)
                .all()
            )
            articles_to_snap: List[Article] = list(inserted_articles)
            inserted_ids = {a.id for a in inserted_articles}
            for old_art in unsnapped_existing:
                if old_art.id not in inserted_ids:
                    articles_to_snap.append(old_art)

            snap_jobs = [
                {
                    "article_id": art.id,
                    "title": art.title,
                    "body": art.body,
                    "category": art.category.slug if art.category else "national",
                    "source_name": art.source.name if art.source else "NewsSnap",
                    "language": art.language or Language.ENGLISH,
                    "language_code": art.language.value if art.language else Language.ENGLISH.value,
                    "image_url": art.image_url,
                }
                for art in articles_to_snap
            ]

            def _compute_bundles_sync() -> List[Tuple[Dict[str, Any], Optional[str], Dict[str, str]]]:
                outputs = []
                for job in snap_jobs:
                    summary_text, translations = _generate_summary_and_translations(
                        title=job["title"],
                        body=job["body"],
                        category=job["category"],
                        source_name=job["source_name"],
                        language_code=job["language_code"],
                        summarizer=summarizer,
                        translate=translate_snaps,
                        use_combined_groq=groq_enabled,
                    )
                    outputs.append((job, summary_text, translations))
                return outputs

            bundle_results = await asyncio.to_thread(_compute_bundles_sync)

            for job, summary_text, translations in bundle_results:
                if not summary_text:
                    continue
                snap = _persist_snap_bundle(
                    db=session,
                    article_id=job["article_id"],
                    language=job["language"],
                    image_url=job["image_url"],
                    summary_text=summary_text,
                    translations=translations,
                )
                if snap is not None:
                    created_snaps += 1
            session.commit()

            for slug, count in per_source_counts.items():
                pipeline_instance.record_success(slug, articles_count=count, db=session)
                pipeline_instance.total_articles_scraped += count

            if inserted_articles:
                try:
                    from src.search.indexer import search_indexer

                    search_indexer.index_batch(inserted_articles)
                except Exception as exc:
                    logger.debug("Meilisearch indexing after live ingest skipped: %s", exc)

            if inserted_articles or created_snaps:
                try:
                    invalidate_all_content_caches()
                except Exception as exc:
                    logger.debug("Cache invalidation after live ingest skipped: %s", exc)

            _last_ingest_ts = time.monotonic()
            duration = round(time.perf_counter() - started, 2)
            logger.info(
                "Live RSS ingest finished: inserted_articles=%d, created_snaps=%d, feed_errors=%d, duration=%.2fs",
                len(inserted_articles),
                created_snaps,
                len(feed_errors),
                duration,
            )

            return {
                "status": "completed",
                "inserted_articles": len(inserted_articles),
                "created_snaps": created_snaps,
                "feed_errors": feed_errors,
                "duration_seconds": duration,
            }
        except Exception as exc:
            session.rollback()
            logger.error("Live RSS ingest failed: %s", exc, exc_info=True)
            return {
                "status": "error",
                "error": str(exc),
                "inserted_articles": 0,
                "created_snaps": 0,
            }
        finally:
            if owns_session and session is not None:
                session.close()
