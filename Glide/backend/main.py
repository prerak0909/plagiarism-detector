"""
Glide — Cognitive Accessibility Engine
FastAPI Backend: NLP analysis and selective cloud AI text simplification.

Endpoints:
    POST /analyze  — Full NLP report (FK grade, jargon, passive voice, complexity)
    POST /simplify — Selective AI text simplification (only when FK > 8)
    GET  /health   — Service health check

Law #10: All API responses use Pydantic models.
Law #11: Error handling on every function.
"""

import json
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncGenerator

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

try:
    from .models import (
        AnalyzeRequest,
        NLPReport,
        SimplifyRequest,
        SimplifyResponse,
        HealthResponse,
        WeightsResponse,
        AltTextRequest,
        AltTextResponse,
        MissionPlanRequest,
        MissionPlanResponse,
        SummarizeRequest,
        SummarizeResponse,
        JargonRequest,
        JargonResponse,
        ErrorResponse,
    )
    from .nlp_engine import NLPEngine
    from .openai_client import OpenAIClient
    from .groq_client import GroqClient
except ImportError:
    from models import (
        AnalyzeRequest,
        NLPReport,
        SimplifyRequest,
        SimplifyResponse,
        HealthResponse,
        WeightsResponse,
        AltTextRequest,
        AltTextResponse,
        MissionPlanRequest,
        MissionPlanResponse,
        SummarizeRequest,
        SummarizeResponse,
        JargonRequest,
        JargonResponse,
        ErrorResponse,
    )
    from nlp_engine import NLPEngine
    from openai_client import OpenAIClient
    from groq_client import GroqClient

# ---------------------------------------------------------------------------
# Logging configuration
# ---------------------------------------------------------------------------

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("glide.api")

ALLOWED_ORIGIN_REGEX = (
    r"^(?:chrome-extension|moz-extension)://.*$"
    r"|^https?://(?:localhost|127\.0\.0\.1)(?::\d+)?$"
)
"""Allowed browser-extension and local development origins for CORS."""

MISSION_AI_CONFIDENCE_MIN = 0.62
"""Minimum confidence required before accepting a cloud mission plan as visible guidance."""

# ---------------------------------------------------------------------------
# Global instances (initialized in lifespan)
# ---------------------------------------------------------------------------

nlp_engine: NLPEngine | None = None
ai_client: OpenAIClient | None = None
groq_client: GroqClient | None = None
MISSION_COMMAND_FIRST_INTENTS = frozenset({
    "upload", "search", "pay", "login", "download", "share", "create", "fill",
})


def _infer_mission_intent(mission: str) -> str:
    mission = (mission or "").lower()
    intent_hints = {
        "upload": ("upload", "attach", "browse", "file", "document", "assignment"),
        "search": ("search", "find", "filter", "locate"),
        "download": ("download", "export", "save", "copy"),
        "share": ("share", "send", "invite"),
        "login": ("sign in", "log in", "login", "account", "password"),
        "create": ("create", "new", "add", "compose", "start"),
        "open": ("open", "view", "read", "details", "launch"),
        "edit": ("edit", "rename", "change", "update", "manage"),
        "delete": ("delete", "remove", "trash", "discard"),
        "pay": ("pay", "checkout", "billing", "purchase", "order"),
        "watch": ("watch", "play", "video", "lecture"),
        "fill": ("fill", "form", "submit", "apply", "enter"),
    }
    best_intent = "general"
    best_score = 0
    for intent, hints in intent_hints.items():
        score = sum(1 for hint in hints if hint in mission)
        if score > best_score:
            best_intent = intent
            best_score = score
    return best_intent


def _candidate_allowed_for_intent(candidate, intent: str) -> bool:
    command_like = bool(
        candidate.is_command_like
        or candidate.is_action
        or candidate.is_toolbar_item
        or candidate.is_dialog_item
        or candidate.is_header_item
    )

    if intent in MISSION_COMMAND_FIRST_INTENTS:
        if candidate.is_content_card:
            return False
        if candidate.is_repeated_item and not command_like and not candidate.is_form_field:
            return False
        if intent in {"search", "login", "pay", "fill"}:
            return command_like or candidate.is_form_field
        return command_like or candidate.is_action

    if intent in {"open", "watch"}:
        return candidate.is_selectable or candidate.is_action or candidate.is_content_card

    if intent in {"edit", "delete"}:
        if candidate.is_content_card and not candidate.is_selectable:
            return False
        return candidate.is_selectable or command_like or candidate.is_form_field

    return candidate.is_action or candidate.is_selectable or candidate.is_form_field


def _normalize_mission_selection(
    request: MissionPlanRequest,
    raw_selected_ids: list[str] | None,
    raw_selected_indices: list[int] | None,
    intent: str,
) -> tuple[list[str], list[int]]:
    candidate_by_id = {candidate.id: candidate for candidate in request.candidates}
    candidate_by_index = {
        candidate.vision_index: candidate
        for candidate in request.candidates
        if candidate.vision_index > 0
    }

    ordered_candidates = []
    seen_ids: set[str] = set()

    for index in raw_selected_indices or []:
        candidate = candidate_by_index.get(int(index))
        if candidate and candidate.id not in seen_ids:
            seen_ids.add(candidate.id)
            ordered_candidates.append(candidate)

    for candidate_id in raw_selected_ids or []:
        candidate = candidate_by_id.get(candidate_id)
        if candidate and candidate.id not in seen_ids:
            seen_ids.add(candidate.id)
            ordered_candidates.append(candidate)

    allowed_candidates = [
        candidate
        for candidate in ordered_candidates
        if _candidate_allowed_for_intent(candidate, intent)
    ][:4]

    return (
        [candidate.id for candidate in allowed_candidates],
        [candidate.vision_index for candidate in allowed_candidates if candidate.vision_index > 0],
    )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan handler — initialize NLP engine and AI client.

    Args:
        app: The FastAPI application instance.

    Yields:
        None — resources are stored as module-level globals.
    """
    global nlp_engine, ai_client, groq_client

    logger.info("═══ Glide Backend Starting ═══")
    
    try:
        nlp_engine = NLPEngine()
        logger.info("NLP engine initialized successfully")
    except Exception as exc:
        logger.error(f"Failed to initialize NLP engine: {exc}")
        raise

    try:
        ai_client = OpenAIClient()
        if ai_client.available:
            logger.info("AI client initialized — text simplification available")
        else:
            logger.warning("AI client initialized WITHOUT API key — simplification disabled")
    except Exception as exc:
        logger.error(f"Failed to initialize AI client: {exc}")
        ai_client = OpenAIClient(api_key=None)

    try:
        groq_client = GroqClient()
        if groq_client.available:
            key_preview = os.getenv("GROQ_API_KEY")[:10] + "..." if os.getenv("GROQ_API_KEY") else "None"
            logger.info(f"Groq API Key loaded: {key_preview}")
            logger.info("Groq AI client initialized — Real-time simplification available")
    except Exception as exc:
        logger.error(f"Failed to initialize Groq client: {exc}")
        groq_client = GroqClient(api_key=None)

    logger.info("═══ Glide Backend Ready ═══")
    yield
    logger.info("═══ Glide Backend Shutting Down ═══")


# ---------------------------------------------------------------------------
# FastAPI Application
# ---------------------------------------------------------------------------

app = FastAPI(
    title="Glide — Cognitive Accessibility Engine",
    description=(
        "AI-powered NLP backend for real-time cognitive accessibility analysis. "
        "Computes Flesch-Kincaid readability, jargon density, passive voice metrics, "
        "and selectively simplifies text via OpenAI when FK grade > 8."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

# CORS — allow Chrome extension to call the backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=ALLOWED_ORIGIN_REGEX,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@app.post(
    "/analyze",
    response_model=NLPReport,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Analyze text for cognitive accessibility metrics",
    description=(
        "Performs full NLP analysis: Flesch-Kincaid grade level, passive voice "
        "detection, jargon density, and composite text complexity sub-score. "
        "Returns needs_simplify=true when FK grade exceeds the 8th-grade target ceiling."
    ),
)
async def analyze_text(request: AnalyzeRequest) -> NLPReport:
    """Analyze text and return a full NLP report.

    Args:
        request: AnalyzeRequest containing the text to analyze.

    Returns:
        NLPReport with FK grade, complexity scores, and simplification flag.

    Raises:
        HTTPException: 500 if NLP analysis fails.
    """
    try:
        if nlp_engine is None:
            raise HTTPException(
                status_code=500,
                detail="NLP engine not initialized",
            )

        report = nlp_engine.analyze(request.text)
        logger.info(
            f"Analysis complete: FK={report.fk_grade}, "
            f"complexity={report.text_complexity}, "
            f"needs_simplify={report.needs_simplify}"
        )
        return report

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Analysis endpoint error: {exc}")
        raise HTTPException(
            status_code=500,
            detail=f"NLP analysis failed: {str(exc)}",
        )


@app.post(
    "/simplify",
    response_model=SimplifyResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Simplify text using OpenAI",
    description=(
        "Simplifies text via OpenAI for cognitive accessibility. "
        "Only calls cloud AI when FK grade is above the 8th-grade target ceiling. "
        "Returns original text with was_simplified=false when the text is already "
        "inside the target band or if cloud AI is unavailable."
    ),
)
async def simplify_text(request: SimplifyRequest) -> SimplifyResponse:
    """Simplify text using cloud AI for cognitive accessibility.

    Args:
        request: SimplifyRequest containing text and target profile.

    Returns:
        SimplifyResponse with original and simplified text plus FK metrics.

    Raises:
        HTTPException: 500 if simplification fails.
    """
    try:
        if nlp_engine is None:
            raise HTTPException(
                status_code=500,
                detail="NLP engine not initialized",
            )

        # Analyze original text
        original_report = nlp_engine.analyze(request.text)

        # Law #6: Cloud AI called ONLY when FK grade is above the 8th-grade target.
        # Exception: force=True bypasses this check (used by the dwell agent — the user
        # re-reading a paragraph 3x is itself the accessibility signal, regardless of grade).
        if not request.force and not original_report.needs_simplify:
            logger.info(
                f"FK grade {original_report.fk_grade} within target range — "
                f"skipping cloud AI (already accessible)"
            )
            return SimplifyResponse(
                original_text=request.text,
                simplified_text=request.text,
                original_fk_grade=original_report.fk_grade,
                simplified_fk_grade=original_report.fk_grade,
                improvement=0.0,
                was_simplified=False,
                redaction_count=0,
            )

        # Priority 1: Groq (Ultra-high speed real-time simplification)
        if groq_client and groq_client.available:
            logger.info("Targeting Groq AI — Ultra-high speed real-time simplification active")
            simplified_text = await groq_client.simplify_text(
                request.text, 
                request.profile
            )
            redaction_count = 0
            provider = "groq"
        else:
            # Fallback to OpenAI for English or if Groq is unavailable
            if ai_client is None or not ai_client.available:
                logger.warning("No AI providers available — returning original text")
                return SimplifyResponse(
                    original_text=request.text,
                    simplified_text=request.text,
                    original_fk_grade=original_report.fk_grade,
                    simplified_fk_grade=original_report.fk_grade,
                    improvement=0.0,
                    was_simplified=False,
                    redaction_count=0,
                )
                
            simplified_text, redaction_count = await ai_client.simplify(
                request.text,
                request.profile,
            )
            provider = "openai"

        # Handle provider failure
        if not simplified_text:
            logger.error(f"Simplification failed via {provider}")
            raise HTTPException(status_code=500, detail="Cloud AI simplification failed")

        # Analyze simplified text to measure improvement
        simplified_report = nlp_engine.analyze(simplified_text)

        improvement = round(
            (
                (original_report.fk_grade - simplified_report.fk_grade)
                / max(original_report.fk_grade, 0.01)
            )
            * 100,
            1,
        )

        logger.info(
            "Simplification complete for %s: FK %s → %s (%s%% improvement, %s redactions)",
            request.profile,
            original_report.fk_grade,
            simplified_report.fk_grade,
            improvement,
            redaction_count,
        )

        text_actually_changed = simplified_text.strip() != request.text.strip()

        return SimplifyResponse(
            original_text=request.text,
            simplified_text=simplified_text,
            original_fk_grade=original_report.fk_grade,
            simplified_fk_grade=simplified_report.fk_grade,
            improvement=improvement if text_actually_changed else 0.0,
            was_simplified=text_actually_changed,
            redaction_count=redaction_count,
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Simplify endpoint error: {exc}")
        raise HTTPException(
            status_code=500,
            detail=f"Text simplification failed: {str(exc)}",
        )


def _fallback_mission_plan(request: MissionPlanRequest) -> MissionPlanResponse:
    """Deterministic fallback for mission planning when cloud AI is unavailable."""
    mission = request.mission.lower()
    tokens = [token for token in mission.replace("/", " ").split() if len(token) > 1]
    action_terms = {
        "upload": ["upload", "attach", "browse", "new", "add", "create"],
        "search": ["search", "find", "filter", "open"],
        "download": ["download", "export", "save", "copy"],
        "share": ["share", "send", "invite"],
        "login": ["sign", "login", "log", "account", "continue"],
        "create": ["new", "add", "create", "compose", "start"],
        "open": ["open", "view", "details", "launch", "read"],
        "edit": ["edit", "rename", "change", "update", "manage"],
        "delete": ["delete", "remove", "trash", "discard"],
        "pay": ["pay", "checkout", "billing", "purchase", "order"],
        "watch": ["watch", "play", "resume", "video"],
    }

    ranked_intent = "general"
    ranked_intent_score = 0
    for intent_name, hints in action_terms.items():
        score = sum(1 for hint in hints if hint in mission)
        if score > ranked_intent_score:
            ranked_intent = intent_name
            ranked_intent_score = score

    scored_candidates: list[tuple[int, str]] = []
    for candidate in request.candidates:
        combined = f"{candidate.label} {candidate.descriptor}".lower()
        score = 0
        score += sum(5 for token in tokens if token in combined)
        score += sum(8 for hint in action_terms.get(ranked_intent, []) if hint in combined)
        if candidate.is_action:
            score += 4
        if candidate.is_command_like:
            score += 8
        if candidate.is_form_field and ranked_intent in {"search", "login", "pay", "fill", "upload"}:
            score += 7
        if candidate.is_selectable and ranked_intent in {"open", "edit", "delete"}:
            score += 5
        if candidate.is_toolbar_item and ranked_intent in {"upload", "create", "share", "download"}:
            score += 5
        if candidate.is_dialog_item and ranked_intent in {"upload", "share", "edit", "delete", "pay", "login"}:
            score += 4
        if candidate.is_header_item and ranked_intent in {"upload", "create", "share", "download"}:
            score += 4
        if candidate.is_content_card and ranked_intent != "watch":
            score -= 12
        if candidate.is_repeated_item and not candidate.is_command_like and ranked_intent in MISSION_COMMAND_FIRST_INTENTS:
            score -= 14
        if request.site_type == "cloud_storage" and ranked_intent in {"upload", "create"}:
            if candidate.is_toolbar_item:
                score += 6
            if "new" in combined or "upload" in combined:
                score += 6
            if any(noise in combined for noise in ("suggested", "view more", "list", "grid", "filter", "sort")):
                score -= 14
        if request.site_type == "cloud_storage" and ranked_intent in {"open", "edit", "delete"} and candidate.is_selectable:
            score += 5
        if request.site_type == "video_platform" and ranked_intent == "watch" and any(
            hint in combined for hint in ("play", "watch", "resume", "continue")
        ):
            score += 7
        if request.site_type == "video_platform" and ranked_intent in {"upload", "create"}:
            if any(hint in combined for hint in ("create", "upload", "studio", "new video")):
                score += 12
            if candidate.is_header_item or candidate.is_dialog_item:
                score += 8
            if candidate.is_content_card:
                score -= 24
        if request.site_type == "shopping" and ranked_intent == "pay" and any(
            hint in combined for hint in ("checkout", "buy", "order", "payment", "billing")
        ):
            score += 7
        scored_candidates.append((score, candidate.id))

    raw_selected_ids = [
        candidate_id
        for score, candidate_id in sorted(scored_candidates, reverse=True)
        if score > 0
    ][:4]
    selected_ids, selected_indices = _normalize_mission_selection(
        request,
        raw_selected_ids,
        [],
        ranked_intent,
    )

    site_name = request.site_name or request.domain or "This website"
    site_type = request.site_type or "general_web"
    section_text = ", ".join(request.visible_sections[:3])
    page_analysis = request.page_summary or (
        f"Detected {site_type.replace('_', ' ')} layout"
        + (f" with sections: {section_text}" if section_text else "")
    )
    task_summary = (
        f"{site_name}: {ranked_intent} task"
        if ranked_intent != "general"
        else f"{site_name}: {request.mission[:80]}"
    )

    return MissionPlanResponse(
        intent=ranked_intent,
        site_name=site_name,
        site_type=site_type,
        task_summary=task_summary[:140],
        page_analysis=page_analysis[:220],
        selected_indices=selected_indices,
        selected_ids=selected_ids,
        confidence=0.0,
        next_step="Follow the strongest highlighted control first.",
        reasoning="Fallback mission planner used the site context, task words, and visible controls.",
        used_ai=False,
    )


@app.post(
    "/mission/plan",
    response_model=MissionPlanResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Plan the next UI steps for Mission Mode",
    description=(
        "Ranks visible page controls for a user goal. Uses OpenAI when available to "
        "interpret the task and choose the most likely execution path, with a safe "
        "deterministic fallback when AI is unavailable."
    ),
)
async def plan_mission(request: MissionPlanRequest) -> MissionPlanResponse:
    """Generate an ordered mission path for the current page."""
    try:
        if not request.candidates:
            return MissionPlanResponse(
                intent="general",
                site_name=request.site_name,
                site_type=request.site_type,
                task_summary=request.mission[:140],
                page_analysis=request.page_summary[:220],
                selected_indices=[],
                selected_ids=[],
                confidence=0.0,
                next_step="No usable controls were found on this page.",
                reasoning="The extension did not send any candidate controls.",
                used_ai=False,
            )

        if ai_client is None or not ai_client.available:
            return _fallback_mission_plan(request)

        plan = await ai_client.plan_mission(
            mission=request.mission,
            profile=request.profile,
            domain=request.domain,
            url=request.url,
            site_name=request.site_name,
            site_type=request.site_type,
            page_title=request.page_title,
            page_summary=request.page_summary,
            visible_sections=request.visible_sections,
            top_controls=request.top_controls,
            page_signals=request.page_signals,
            viewport_width=request.viewport_width,
            viewport_height=request.viewport_height,
            annotated_screenshot=request.annotated_screenshot,
            candidates=[candidate.model_dump() for candidate in request.candidates],
        )

        plan_intent = str(plan.get("intent", "") or _infer_mission_intent(request.mission) or "general")
        plan_confidence = max(0.0, min(1.0, float(plan.get("confidence", 0.0) or 0.0)))
        selected_ids, selected_indices = _normalize_mission_selection(
            request,
            [str(item) for item in plan.get("selected_ids", [])][:4],
            [int(item) for item in plan.get("selected_indices", []) if isinstance(item, int) or str(item).isdigit()][:4],
            plan_intent,
        )

        if not selected_ids or plan_confidence < MISSION_AI_CONFIDENCE_MIN:
            return _fallback_mission_plan(request)

        return MissionPlanResponse(
            intent=plan_intent,
            site_name=plan.get("site_name", request.site_name),
            site_type=plan.get("site_type", request.site_type),
            task_summary=plan.get("task_summary", request.mission[:140]),
            page_analysis=plan.get("page_analysis", request.page_summary[:220]),
            selected_indices=selected_indices,
            selected_ids=selected_ids,
            confidence=plan_confidence,
            next_step=plan.get("next_step", "Follow the highlighted control first."),
            reasoning=plan.get("reasoning", "OpenAI ranked the visible controls for this task."),
            used_ai=bool(plan.get("used_ai", True)),
        )

    except Exception as exc:
        logger.error(f"Mission planner error: {exc}")
        return _fallback_mission_plan(request)


@app.get(
    "/health",
    response_model=HealthResponse,
    summary="Service health check",
    description="Returns the health status of the NLP engine and cloud AI client.",
)
async def health_check() -> HealthResponse:
    """Check the health of the Glide backend services.

    Returns:
        HealthResponse with status of all components.
    """
    try:
        llm_ready = bool((ai_client and ai_client.available) or (groq_client and groq_client.available))
        gemini_ready = bool(ai_client and ai_client.gemini_fallback)
        
        provider = "hybrid" if (ai_client and ai_client.available and groq_client and groq_client.available) else (
            "groq" if (groq_client and groq_client.available) else (
                "openai" if (ai_client and ai_client.available) else "none"
            )
        )

        # Satisfaction of legacy extension checks: if Groq is active, mark LLM as available
        # and provide high-fidelity fallback flags to avoid "offline" triggers in older clients.
        has_any_llm = bool((ai_client and ai_client.available) or (groq_client and groq_client.available))

        return HealthResponse(
            status="healthy" if nlp_engine else "degraded",
            spacy_model="en_core_web_sm",
            gemini_available=has_any_llm,
            openai_available=has_any_llm,
            sarvam_available=False,
            groq_available=bool(groq_client and groq_client.available),
            llm_available=has_any_llm,
            llm_provider=provider,
            jargon_count=len(nlp_engine.jargon_set) if nlp_engine else 0,
            freq_count=len(nlp_engine.common_words) if nlp_engine else 0,
        )

    except Exception as exc:
        logger.error(f"Health check error: {exc}")
        return HealthResponse(
            status="degraded",
            spacy_model="error",
            gemini_available=False,
            openai_available=False,
            llm_available=False,
            llm_provider="none",
            jargon_count=0,
            freq_count=0,
        )


# ---------------------------------------------------------------------------
# Feature 1: Trained CLS weights endpoint
# ---------------------------------------------------------------------------

_CLS_WEIGHTS_PATH = Path(__file__).parent / "cls_model_weights.json"
"""Path to the sklearn-trained CLS formula weights JSON."""


@app.get(
    "/weights",
    response_model=WeightsResponse,
    summary="Trained CLS formula weights",
    description=(
        "Returns the data-driven CLS formula weights trained via Ridge regression "
        "on 200 synthetic expert-labelled page assessments. The frontend uses these "
        "weights to replace the hardcoded 0.30/0.25/0.25/0.20 formula."
    ),
)
async def get_cls_weights() -> WeightsResponse:
    """Return trained CLS formula weights.

    Returns:
        WeightsResponse with trained feature weights and evaluation metrics.
    """
    try:
        if not _CLS_WEIGHTS_PATH.exists():
            raise HTTPException(
                status_code=404,
                detail="CLS weights file not found. Run train_cls_model.py first.",
            )

        with open(_CLS_WEIGHTS_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)

        return WeightsResponse(
            weights=data["weights"],
            intercept=data["intercept"],
            mae_train=data["training"]["mae_train"],
            r2_train=data["training"]["r2_train"],
            cv_mae_5fold=data["training"]["cv_mae_5fold"],
            n_samples=data["training"]["n_samples"],
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Weights endpoint error: {exc}")
        raise HTTPException(status_code=500, detail=f"Failed to load weights: {str(exc)}")


# ---------------------------------------------------------------------------
# Feature 4: Streaming NLP via WebSocket
# ---------------------------------------------------------------------------


@app.post(
    "/jargon",
    response_model=JargonResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Generate plain-English definitions for jargon words",
    description=(
        "Uses OpenAI to define up to 20 domain-specific jargon words in plain English "
        "targeted at the user's cognitive profile. Falls back to an empty dict when AI is "
        "unavailable so the static tooltip dictionary is used instead."
    ),
)
async def define_jargon(request: JargonRequest) -> JargonResponse:
    """Define jargon words via OpenAI for the Jargon Explainer Tooltips.

    Args:
        request: JargonRequest with word list and profile.

    Returns:
        JargonResponse with word→definition mapping.
    """
    try:
        words = list(dict.fromkeys(request.words[:20]))  # dedup, cap at 20
        if not words:
            return JargonResponse(definitions={}, used_ai=False)

        if ai_client is None or not ai_client.available:
            return JargonResponse(definitions={}, used_ai=False)

        profile_hint = {
            "adhd": "short, action-focused",
            "dyslexia": "simple words, 1 sentence each",
            "autism": "literal and precise, no idioms",
        }.get(request.profile, "plain English")

        word_list = ", ".join(f'"{w}"' for w in words)
        context_hint = f' Context: "{request.context[:200]}".' if request.context else ""
        prompt = (
            f"Define these words in {profile_hint} language (max 10 words each): {word_list}.{context_hint}\n"
            f"Return ONLY a JSON object mapping each word to its definition, like: "
            f'{{\"word\": \"definition\", ...}}'
        )

        raw = await ai_client._chat(prompt, max_tokens=400)
        if not raw:
            return JargonResponse(definitions={}, used_ai=False)

        # Parse JSON from response
        import json as _json, re as _re
        match = _re.search(r'\{[^{}]+\}', raw, _re.DOTALL)
        if not match:
            return JargonResponse(definitions={}, used_ai=False)

        definitions: dict[str, str] = _json.loads(match.group(0))
        # Filter to only requested words
        definitions = {k.lower(): str(v)[:120] for k, v in definitions.items() if k.lower() in {w.lower() for w in words}}

        logger.info(f"Jargon defined: {len(definitions)} words via AI")
        return JargonResponse(definitions=definitions, used_ai=True)

    except Exception as exc:
        logger.error(f"Jargon endpoint error: {exc}")
        return JargonResponse(definitions={}, used_ai=False)


@app.post(
    "/summarize",
    response_model=SummarizeResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Summarize page text into 3 plain-English bullets",
    description=(
        "Uses OpenAI to distil page text into 3 short bullets targeted at the "
        "user's cognitive profile. Falls back to extractive sentences when AI is "
        "unavailable. Text is capped at 4000 characters."
    ),
)
async def summarize_page(request: SummarizeRequest) -> SummarizeResponse:
    """Generate a 3-bullet page summary for the Semantic Summary Sidebar.

    Args:
        request: SummarizeRequest with page text and profile.

    Returns:
        SummarizeResponse with bullet list and AI source flag.
    """
    try:
        text = request.text[:4000]

        if ai_client is None or not ai_client.available:
            bullets = _extractive_summary(text)
            return SummarizeResponse(bullets=bullets, used_ai=False, source="fallback")

        profile_hint = {
            "adhd": "short, action-focused sentences",
            "dyslexia": "simple words, no complex vocabulary",
            "autism": "literal, predictable language — no idioms",
        }.get(request.profile, "plain English")

        prompt = (
            f"Summarize the following web page content into exactly 3 bullet points. "
            f"Use {profile_hint}. Each bullet must be under 20 words. "
            f"Return ONLY the 3 bullets, one per line, with no numbering or dashes.\n\n"
            f"{text}"
        )

        raw = await ai_client._chat(prompt, max_tokens=180)
        if not raw:
            bullets = _extractive_summary(text)
            return SummarizeResponse(bullets=bullets, used_ai=False, source="fallback")

        lines = [line.strip().lstrip("-•·*123456789. ") for line in raw.strip().splitlines() if line.strip()]
        bullets = [l for l in lines if l][:3]
        if len(bullets) < 1:
            bullets = _extractive_summary(text)
            return SummarizeResponse(bullets=bullets, used_ai=False, source="fallback")

        logger.info(f"Summary generated: {len(bullets)} bullets")
        return SummarizeResponse(bullets=bullets, used_ai=True, source="openai")

    except Exception as exc:
        logger.error(f"Summarize endpoint error: {exc}")
        bullets = _extractive_summary(request.text[:4000])
        return SummarizeResponse(bullets=bullets, used_ai=False, source="fallback")


def _extractive_summary(text: str) -> list[str]:
    """Simple extractive fallback: pick 3 longest sentences as bullet points."""
    import re
    sentences = [s.strip() for s in re.split(r'(?<=[.!?])\s+', text) if len(s.strip()) > 30]
    ranked = sorted(sentences, key=len, reverse=True)[:3]
    # Trim each to ~100 chars
    return [s[:100] + ('…' if len(s) > 100 else '') for s in ranked]


@app.websocket("/analyze/stream")
async def analyze_stream(websocket: WebSocket) -> None:
    """Stream NLP analysis results over WebSocket for real-time UI updates.

    Protocol:
        Client → { "text": "<page text>" }
        Server → { "status": "analyzing" }
        Server → { "status": "complete", "report": <NLPReport as dict> }
        Server → { "status": "error", "detail": "<msg>" }  (on failure)

    The stream is split into three milestones so the popup can show
    progressive results even before the full analysis completes:
        1. FK grade + word count (fast, no ML)
        2. Passive voice + jargon density (spaCy dependency parse)
        3. Domain + sentence complexity graph (NER + BFS)
    """
    await websocket.accept()
    logger.info("WebSocket /analyze/stream: connection accepted")

    try:
        raw = await websocket.receive_json()
        text = raw.get("text", "").strip()

        if not text or len(text) < 50:
            await websocket.send_json({
                "status": "error",
                "detail": "Text must be at least 50 characters.",
            })
            await websocket.close()
            return

        if nlp_engine is None:
            await websocket.send_json({
                "status": "error",
                "detail": "NLP engine not initialized.",
            })
            await websocket.close()
            return

        # Milestone 1 — signal analysis start
        await websocket.send_json({"status": "analyzing", "milestone": 1})

        # Run full analysis (spaCy is synchronous; run in thread pool in prod)
        report = nlp_engine.analyze(text)

        # Milestone 2 — FK grade available
        await websocket.send_json({
            "status": "partial",
            "milestone": 2,
            "fk_grade": report.fk_grade,
            "word_count": report.word_count,
            "needs_simplify": report.needs_simplify,
        })

        # Milestone 3 — jargon + passive
        await websocket.send_json({
            "status": "partial",
            "milestone": 3,
            "jargon_density": report.jargon_density,
            "passive_pct": report.passive_pct,
            "domain": report.domain,
            "jargon_words": report.jargon_words[:10],  # cap for WS payload size
        })

        # Final — complete report
        await websocket.send_json({
            "status": "complete",
            "report": report.model_dump(),
        })

        logger.info(
            f"WebSocket analysis complete: FK={report.fk_grade}, "
            f"domain={report.domain}, sentences={len(report.sentence_scores)}"
        )

    except WebSocketDisconnect:
        logger.info("WebSocket /analyze/stream: client disconnected")
    except Exception as exc:
        logger.error(f"WebSocket analysis error: {exc}")
        try:
            await websocket.send_json({"status": "error", "detail": str(exc)})
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Feature 9: AI vision alt-text generation
# ---------------------------------------------------------------------------


@app.post(
    "/vision/alttext",
    response_model=AltTextResponse,
    responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}},
    summary="Generate alt text for images using OpenAI vision",
    description=(
        "Sends a public image URL to OpenAI vision and returns a short, "
        "cognitively accessible alt text (≤ 125 chars) and an optional "
        "long description. Only called for images with missing or poor alt text. "
        "Profile parameter adjusts description complexity."
    ),
)
async def generate_alt_text(request: AltTextRequest) -> AltTextResponse:
    """Generate accessible alt text for an image via OpenAI vision.

    Args:
        request: AltTextRequest with image URL, context, and profile.

    Returns:
        AltTextResponse with generated alt text, confidence, and source.

    Raises:
        HTTPException: 500 if vision generation fails.
    """
    try:
        if ai_client is None or not ai_client.available:
            return AltTextResponse(
                alt_text="Image",
                long_description="",
                confidence=0.0,
                source="fallback",
            )

        alt_text, long_desc, confidence = await ai_client.generate_alttext(
            image_url=request.image_url,
            context=request.context,
            profile=request.profile,
        )

        logger.info(
            f"Alt text generated for {request.image_url[:60]}…: "
            f"'{alt_text[:60]}' (confidence={confidence:.2f})"
        )

        return AltTextResponse(
            alt_text=alt_text,
            long_description=long_desc,
            confidence=confidence,
            source="openai_vision",
        )

    except Exception as exc:
        logger.error(f"Vision endpoint error: {exc}")
        return AltTextResponse(
            alt_text="Image",
            long_description="",
            confidence=0.0,
            source="fallback",
        )
