"""NewsSnap AI - API module."""

import asyncio
import logging
import os
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import src.config.database as database_cfg
from src.api.admin import router as admin_router
from src.api.auth import router as auth_router
from src.api.categories import router as categories_router
from src.api.comments import router as comments_router
from src.api.feed import router as feed_router
from src.api.interactions import router as interactions_router
from src.api.middleware import RateLimitMiddleware
from src.api.notifications import router as notifications_router
from src.api.search import router as search_router
from src.api.sources import registry as sources_registry
from src.api.sources import router as sources_router
from src.api.stories import router as stories_router
from src.api.trending import router as trending_router
from src.api.users import router as users_router
from src.config.settings import settings
from src.utils.cache import get_redis_client

logger = logging.getLogger(__name__)


def _should_run_background_ingest() -> bool:
    """Skip background network/scheduler jobs during pytest runs or when explicitly disabled."""
    if os.environ.get("PYTEST_CURRENT_TEST") or "pytest" in sys.modules:
        return False
    if os.environ.get("DISABLE_AUTO_INGEST") == "1":
        return False
    return True


async def _bootstrap_live_feed() -> None:
    """Populate fresh RSS + Groq snaps shortly after boot if the DB is empty or stale."""
    from src.models.article import Article
    from src.models.snap import Snap
    from src.scheduler.live_ingest import run_live_rss_ingest

    await asyncio.sleep(1.2)
    needs_ingest = False
    db = database_cfg.SessionLocal()
    try:
        snap_count = db.query(Snap).count()
        latest_article = db.query(Article).order_by(Article.publish_time.desc()).first()
        if snap_count < 6 or latest_article is None:
            needs_ingest = True
        elif latest_article.publish_time and (datetime.utcnow() - latest_article.publish_time) > timedelta(minutes=25):
            needs_ingest = True
    except Exception as exc:
        logger.warning("Startup feed freshness check skipped: %s", exc)
    finally:
        db.close()

    if needs_ingest:
        try:
            await run_live_rss_ingest(max_articles=6, min_interval_seconds=60.0)
        except Exception as exc:
            logger.warning("Initial background live RSS ingest failed: %s", exc)


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    """Manage source config loading, background ingest scheduler, and clean shutdown."""
    try:
        loaded = sources_registry.load_from_disk()
        logger.info("Loaded %d source configurations on startup.", loaded)
    except Exception as exc:
        logger.warning("Source config preload failed: %s", exc)

    bootstrap_task: asyncio.Task | None = None
    scheduler_started = False

    if _should_run_background_ingest():
        try:
            import src.models  # noqa: F401
            from src.models.base import Base

            Base.metadata.create_all(bind=database_cfg.engine)
        except Exception as exc:
            logger.warning("Startup table check skipped: %s", exc)

        try:
            from src.scheduler.jobs import start_scheduler

            start_scheduler(interval_minutes=15, async_mode=True)
            scheduler_started = True
        except Exception as exc:
            logger.warning("Failed to start background scheduler: %s", exc)

        bootstrap_task = asyncio.create_task(_bootstrap_live_feed())

    try:
        yield
    finally:
        if bootstrap_task is not None and not bootstrap_task.done():
            bootstrap_task.cancel()
        if scheduler_started:
            try:
                from src.scheduler.jobs import stop_scheduler

                stop_scheduler()
            except Exception:
                pass


app = FastAPI(
    title="NewsSnap AI API",
    description="API for the NewsSnap AI application",
    version="0.1.0",
    lifespan=lifespan,
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RateLimitMiddleware)

# Include routers
app.include_router(admin_router)
app.include_router(sources_router)
app.include_router(auth_router)
app.include_router(users_router)
app.include_router(stories_router)
app.include_router(feed_router)
app.include_router(search_router)
app.include_router(interactions_router)
app.include_router(comments_router)
app.include_router(categories_router)
app.include_router(trending_router)
app.include_router(notifications_router)


@app.get("/health")
def health_check():
    """Production health check endpoint for load balancers and deployment probes."""
    redis_client = get_redis_client()
    cache_mode = "redis" if redis_client is not None else "in_memory_fallback"
    return {
        "status": "ok",
        "service": "newssnap-api",
        "version": app.version,
        "cache": cache_mode,
    }
