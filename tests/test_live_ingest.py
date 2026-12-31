"""Tests for lightweight RSS + Groq live news ingestion (src/scheduler/live_ingest.py)."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import src.models  # noqa: F401
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from src.config.settings import Language
from src.models.article import Article
from src.models.base import Base
from src.models.snap import Snap, SnapTranslation
from src.scheduler.live_ingest import LiveRSSFeed, run_live_rss_ingest


@pytest.fixture
def sqlite_session():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    session_factory = sessionmaker(bind=engine)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()


@pytest.mark.asyncio
async def test_live_rss_ingest_creates_articles_snaps_and_translations(sqlite_session):
    sample_rss = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
      <channel>
        <title>The Hindu</title>
        <item>
          <title>ISRO unveils next-generation orbital launch vehicle roadmap in Bengaluru</title>
          <link>https://www.thehindu.com/sci-tech/science/isro-orbital-roadmap/article123456.ece</link>
          <description><![CDATA[Indian Space Research Organisation announced plans today in Bengaluru to expand heavy-lift orbital launch capacity from Sriharikota with next-generation reusable booster stages scheduled for testing next year.]]></description>
          <pubDate>Tue, 31 Dec 2026 08:30:00 GMT</pubDate>
          <category>science</category>
          <media:content url="https://example.com/isro-launch.jpg" />
        </item>
      </channel>
    </rss>
    """

    mock_response = MagicMock()
    mock_response.text = sample_rss
    mock_response.raise_for_status = MagicMock()

    mock_http_client = MagicMock()
    mock_http_client.__aenter__ = AsyncMock(return_value=mock_http_client)
    mock_http_client.__aexit__ = AsyncMock(return_value=None)
    mock_http_client.get = AsyncMock(return_value=mock_response)

    test_feeds = (
        LiveRSSFeed(
            source_slug="thehindu",
            source_name="The Hindu",
            base_url="https://www.thehindu.com",
            feed_url="https://www.thehindu.com/feeder/default.rss",
            default_category="national",
        ),
    )

    translations_payload = {
        "hi": "बेंगलुरु में इसरो ने अगले वर्ष के लिए पुन: प्रयोज्य रॉकेट क्षमता बढ़ाने की नई योजना की घोषणा की।",
        "ta": "பெங்களூருவில் இஸ்ரோ புதிய மறுபயன்பாட்டு ராக்கெட் திட்டத்தை அறிவித்தது.",
        "te": "బెంగళూరులో ఇస్రో కొత్త ప్రయోగ వాహన ప్రణాళికను ప్రకటించింది.",
        "kn": "ಬೆಂಗಳೂರಿನಲ್ಲಿ ಇಸ್ರೋ ಹೊಸ ಉಡಾವಣಾ ವಾಹನ ಯೋಜನೆಯನ್ನು ಪ್ರಕಟಿಸಿದೆ.",
    }

    with (
        patch("src.scheduler.live_ingest.LIVE_RSS_FEEDS", test_feeds),
        patch("src.scheduler.live_ingest.httpx.AsyncClient", return_value=mock_http_client),
        patch(
            "src.scheduler.live_ingest.StaticScraper.fetch_article",
            new=AsyncMock(return_value={"body": None, "image_url": None}),
        ),
        patch("src.scheduler.live_ingest._has_valid_groq_key", return_value=True),
        patch("src.scheduler.live_ingest._resolve_active_groq_model", return_value="openai/gpt-oss-20b"),
        patch("src.scheduler.live_ingest._generate_snap_bundle_groq", return_value=(None, {})),
        patch("src.scheduler.live_ingest.SummarizerAgent") as mock_sum_cls,
        patch("src.scheduler.live_ingest._translate_summary_batch_groq", return_value=translations_payload),
    ):
        mock_sum_cls.return_value.summarize.return_value = MagicMock(
            summary="ISRO unveiled an orbital launch roadmap in Bengaluru aimed at reusable booster missions from Sriharikota."
        )

        first = await run_live_rss_ingest(db=sqlite_session, max_articles=5)
        assert first["status"] == "completed"
        assert first["inserted_articles"] == 1
        assert first["created_snaps"] == 1

        articles = sqlite_session.query(Article).all()
        snaps = sqlite_session.query(Snap).all()
        translations = sqlite_session.query(SnapTranslation).all()
        assert len(articles) == 1
        assert articles[0].image_url == "https://example.com/isro-launch.jpg"
        assert len(snaps) == 1
        assert "ISRO unveiled" in snaps[0].summary
        assert len(translations) == 4
        assert any(t.language == Language.HINDI for t in translations)

        # Second run on same URL must deduplicate and not create duplicates
        second = await run_live_rss_ingest(db=sqlite_session, max_articles=5)
        assert second["inserted_articles"] == 0
        assert second["created_snaps"] == 0
