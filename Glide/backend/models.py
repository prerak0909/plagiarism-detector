"""
Glide — Cognitive Accessibility Engine
Pydantic models for all FastAPI request/response schemas.

Every API response uses a Pydantic model — Law #10.
All fields have type hints and descriptions.
"""

from pydantic import BaseModel, Field
from typing import Optional


class AnalyzeRequest(BaseModel):
    """Request body for the /analyze endpoint.

    Attributes:
        text: The visible page text extracted from the DOM.
              Minimum 50 characters for meaningful analysis.
    """
    text: str = Field(
        ...,
        min_length=50,
        description="Visible page text extracted from the DOM, minimum 50 characters."
    )


class NLPReport(BaseModel):
    """Full NLP analysis report returned by the /analyze endpoint.

    Contains readability metrics, complexity scores, and the simplification
    trigger flag based on FK grade above the 6th–8th grade target band.

    Attributes:
        fk_grade: Flesch-Kincaid grade level (0.0–20.0).
        text_complexity: Composite text complexity sub-score (0.0–1.0).
        passive_pct: Fraction of tokens using passive voice (0.0–1.0).
        jargon_density: Fraction of words identified as jargon (0.0–1.0).
        jargon_words: List of jargon words found in the text.
        word_count: Total word count of analyzed text.
        sentence_count: Total sentence count of analyzed text.
        syllable_count: Total syllable count of analyzed text.
        needs_simplify: True if FK grade is above the 8th-grade target ceiling.
    """
    fk_grade: float = Field(
        ...,
        ge=0.0,
        le=20.0,
        description="Flesch-Kincaid grade level, clamped to 0.0–20.0."
    )
    text_complexity: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Composite text complexity sub-score for CLS formula."
    )
    passive_pct: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Fraction of tokens using passive voice constructions."
    )
    jargon_density: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        description="Fraction of words identified as domain-specific jargon."
    )
    jargon_words: list[str] = Field(
        default_factory=list,
        description="List of jargon words found in the text."
    )
    word_count: int = Field(
        ...,
        ge=0,
        description="Total word count of analyzed text."
    )
    sentence_count: int = Field(
        ...,
        ge=1,
        description="Total sentence count (minimum 1 to avoid division by zero)."
    )
    syllable_count: int = Field(
        ...,
        ge=0,
        description="Total syllable count of analyzed text."
    )
    needs_simplify: bool = Field(
        ...,
        description="True if FK grade is above the 8th-grade target ceiling."
    )
    domain: str = Field(
        default="general",
        description="Detected content domain: medical, legal, tech, finance, or general."
    )
    language: str = Field(
        default="en",
        description="Detected ISO 639-1 language code (e.g., 'en', 'hi', 'bn')."
    )
    sentence_scores: list["SentenceComplexityScore"] = Field(
        default_factory=list,
        description="Per-sentence BFS complexity scores (top 10 most complex)."
    )


class SimplifyRequest(BaseModel):
    """Request body for the /simplify endpoint.

    Attributes:
        text: The text to simplify using cloud AI.
        profile: The cognitive profile to optimize for (adhd, dyslexia, autism).
        force: Skip the FK-grade target-band check and always call cloud AI.
               Used by the dwell agent where re-reading is the accessibility signal.
    """
    text: str = Field(
        ...,
        min_length=1,
        description="Text to simplify via cloud AI."
    )
    profile: str = Field(
        default="adhd",
        pattern="^(adhd|dyslexia|autism)$",
        description="Cognitive profile: adhd, dyslexia, or autism."
    )
    force: bool = Field(
        default=False,
        description="If true, skip the FK-grade check and always call AI."
    )


class SimplifyResponse(BaseModel):
    """Response body from the /simplify endpoint.

    Attributes:
        original_text: The original text before simplification.
        simplified_text: The simplified text after AI processing.
        original_fk_grade: FK grade of the original text.
        simplified_fk_grade: FK grade of the simplified text.
        improvement: Percentage improvement in FK grade.
        was_simplified: Whether cloud AI was actually called after the target-band check.
    """
    original_text: str = Field(
        ...,
        description="The original text before simplification."
    )
    simplified_text: str = Field(
        ...,
        description="The simplified text after AI processing."
    )
    original_fk_grade: float = Field(
        ...,
        ge=0.0,
        le=20.0,
        description="FK grade of the original text."
    )
    simplified_fk_grade: float = Field(
        ...,
        ge=0.0,
        le=20.0,
        description="FK grade of the simplified text."
    )
    improvement: float = Field(
        ...,
        description="Percentage improvement in FK grade (positive = better)."
    )
    was_simplified: bool = Field(
        ...,
        description="Whether cloud AI was actually called."
    )
    redaction_count: int = Field(
        default=0,
        ge=0,
        description="Number of sensitive tokens masked before cloud simplification."
    )


class SentenceComplexityScore(BaseModel):
    """Complexity score for a single sentence in the dependency graph.

    Attributes:
        sentence: The sentence text (truncated to 120 chars).
        complexity: Sentence-level complexity 0.0–1.0 (tree depth / max_depth).
        tree_depth: Maximum BFS depth of the spaCy dependency tree.
        token_count: Number of tokens in the sentence.
        needs_simplify: True if this sentence alone exceeds FK_SIMPLIFY_THRESHOLD.
    """
    sentence: str = Field(..., description="Sentence text (first 120 chars).")
    complexity: float = Field(..., ge=0.0, le=1.0, description="Sentence complexity 0.0–1.0.")
    tree_depth: int = Field(..., ge=0, description="Max BFS depth of dependency tree.")
    token_count: int = Field(..., ge=0, description="Token count in the sentence.")
    needs_simplify: bool = Field(..., description="True if sentence exceeds complexity threshold.")


class HealthResponse(BaseModel):
    """Response body for the /health endpoint.

    Attributes:
        status: Service health status string.
        spacy_model: Name of the loaded spaCy model.
        gemini_available: Backward-compatible flag for the legacy provider.
        openai_available: Whether the OpenAI API key is configured.
        llm_available: Whether any cloud AI provider is configured.
        llm_provider: Active cloud AI provider.
        jargon_count: Number of terms in the jargon lexicon.
        freq_count: Number of words in the common-word frequency list.
    """
    status: str = Field(
        ...,
        description="Service health status: 'healthy' or 'degraded'."
    )
    spacy_model: str = Field(
        ...,
        description="Name of the loaded spaCy model."
    )
    gemini_available: bool = Field(
        ...,
        description="Backward-compatible flag for legacy Gemini availability."
    )
    openai_available: bool = Field(
        default=False,
        description="Whether the OpenAI API key is configured."
    )
    llm_available: bool = Field(
        default=False,
        description="Whether any cloud AI provider is configured."
    )
    sarvam_available: bool = Field(
        default=False,
        description="Whether the Sarvam AI API key is configured."
    )
    groq_available: bool = Field(
        default=False,
        description="Whether the Groq AI API key is configured."
    )
    llm_provider: str = Field(
        default="none",
        description="Active cloud AI provider."
    )
    jargon_count: int = Field(
        ...,
        ge=0,
        description="Number of terms in the jargon lexicon."
    )
    freq_count: int = Field(
        ...,
        ge=0,
        description="Number of words in the common-word frequency list."
    )


class WeightsResponse(BaseModel):
    """Trained CLS formula weights returned by /weights endpoint.

    Attributes:
        weights: Dict of feature → trained weight (sum ≈ 1.0).
        intercept: Regression intercept (small, near 0).
        mae_train: Training MAE of the Ridge regression model.
        r2_train: R² score of the trained model.
        cv_mae_5fold: 5-fold cross-validation MAE.
        n_samples: Number of synthetic training samples used.
    """
    weights: dict[str, float] = Field(..., description="Feature weights (sum ≈ 1.0).")
    intercept: float = Field(..., description="Regression intercept.")
    mae_train: float = Field(..., ge=0.0, description="Training MAE.")
    r2_train: float = Field(..., description="R² score.")
    cv_mae_5fold: float = Field(..., ge=0.0, description="5-fold CV MAE.")
    n_samples: int = Field(..., ge=0, description="Training sample count.")


class AltTextRequest(BaseModel):
    """Request body for the /vision/alttext endpoint.

    Attributes:
        image_url: Public URL of the image to describe.
        context: Surrounding page text for context-aware alt text.
        profile: Cognitive profile to calibrate description complexity.
    """
    image_url: str = Field(..., description="Public URL of the image.")
    context: str = Field(
        default="",
        max_length=500,
        description="Surrounding page text (up to 500 chars) for context."
    )
    profile: str = Field(
        default="adhd",
        pattern="^(adhd|dyslexia|autism)$",
        description="Cognitive profile: adhd, dyslexia, or autism."
    )


class AltTextResponse(BaseModel):
    """Response from the /vision/alttext endpoint.

    Attributes:
        alt_text: Generated accessibility alt text (plain English, ≤ 125 chars).
        long_description: Optional longer description for complex images.
        confidence: Model confidence 0.0–1.0.
        source: 'openai_vision' or 'fallback'.
    """
    alt_text: str = Field(..., description="Short alt text (≤ 125 chars).")
    long_description: str = Field(default="", description="Extended description for complex images.")
    confidence: float = Field(..., ge=0.0, le=1.0, description="Model confidence.")
    source: str = Field(..., description="'openai_vision' or 'fallback'.")


class MissionCandidate(BaseModel):
    """Candidate UI element summary for AI mission planning."""
    id: str = Field(..., description="Stable candidate id from the extension.")
    vision_index: int = Field(default=0, description="Visible number shown on the annotated screenshot.")
    label: str = Field(default="", description="Short visible label for the candidate.")
    descriptor: str = Field(default="", description="Additional context and attributes.")
    href: str = Field(default="", description="Link target when present.")
    tag: str = Field(default="", description="HTML tag name.")
    role: str = Field(default="", description="ARIA role if present.")
    type: str = Field(default="", description="Input/button type when applicable.")
    center_x: float = Field(default=0.0, description="Candidate center x as a 0-1 viewport ratio.")
    center_y: float = Field(default=0.0, description="Candidate center y as a 0-1 viewport ratio.")
    width_ratio: float = Field(default=0.0, description="Candidate width as a 0-1 viewport ratio.")
    height_ratio: float = Field(default=0.0, description="Candidate height as a 0-1 viewport ratio.")
    is_action: bool = Field(default=False, description="Whether the candidate is an action-like control.")
    is_selectable: bool = Field(default=False, description="Whether the candidate behaves like a selectable row/tile/item.")
    is_form_field: bool = Field(default=False, description="Whether the candidate is an input/select/textarea field.")
    is_command_like: bool = Field(default=False, description="Whether the candidate looks like a command rather than content.")
    is_toolbar_item: bool = Field(default=False, description="Whether the candidate appears in a toolbar.")
    is_dialog_item: bool = Field(default=False, description="Whether the candidate appears in a dialog or menu.")
    is_header_item: bool = Field(default=False, description="Whether the candidate appears in a page header or masthead.")
    is_repeated_item: bool = Field(default=False, description="Whether the candidate appears to be one of many repeated cards/items.")
    is_content_card: bool = Field(default=False, description="Whether the candidate is a content tile/card rather than a task control.")


class MissionPlanRequest(BaseModel):
    """Request body for AI-assisted mission planning."""
    mission: str = Field(..., min_length=2, max_length=160, description="Natural-language user goal.")
    profile: str = Field(
        default="adhd",
        pattern="^(adhd|dyslexia|autism)$",
        description="Cognitive profile: adhd, dyslexia, or autism."
    )
    domain: str = Field(default="", description="Current website hostname.")
    url: str = Field(default="", description="Current page URL.")
    site_name: str = Field(default="", description="Detected website or app name.")
    site_type: str = Field(default="", description="Detected site category such as cloud_storage or shopping.")
    page_title: str = Field(default="", description="Current document title.")
    page_summary: str = Field(default="", description="Short summary of visible sections and controls.")
    visible_sections: list[str] = Field(
        default_factory=list,
        description="Visible high-level section labels from the page."
    )
    top_controls: list[str] = Field(
        default_factory=list,
        description="Most visible primary controls currently on the page."
    )
    page_signals: list[str] = Field(
        default_factory=list,
        description="Lightweight page-state signals such as dialogs, forms, or videos."
    )
    viewport_width: int = Field(default=0, description="Viewport width used for screenshot/candidate extraction.")
    viewport_height: int = Field(default=0, description="Viewport height used for screenshot/candidate extraction.")
    annotated_screenshot: str = Field(
        default="",
        description="Annotated visible-page screenshot as a data URL with numbered candidate boxes."
    )
    candidates: list[MissionCandidate] = Field(
        default_factory=list,
        description="Ranked candidate controls/items extracted from the page."
    )


class MissionPlanResponse(BaseModel):
    """Response from the AI mission planner."""
    intent: str = Field(default="general", description="AI-selected task intent.")
    site_name: str = Field(default="", description="Website or app name used for planning.")
    site_type: str = Field(default="", description="Detected site category used for planning.")
    task_summary: str = Field(default="", description="Short summary of the interpreted user task.")
    page_analysis: str = Field(default="", description="Short summary of the current page state.")
    selected_indices: list[int] = Field(
        default_factory=list,
        description="Vision indices in best-guess execution order."
    )
    selected_ids: list[str] = Field(
        default_factory=list,
        description="Candidate ids in best-guess execution order."
    )
    confidence: float = Field(
        default=0.0,
        ge=0.0,
        le=1.0,
        description="Planner confidence in the visible step sequence."
    )
    next_step: str = Field(default="", description="Short next-step explanation for the user.")
    reasoning: str = Field(default="", description="Brief rationale for the ranked path.")
    used_ai: bool = Field(default=False, description="Whether the AI model produced the ranking.")


class JargonRequest(BaseModel):
    """Request body for the /jargon endpoint."""
    words: list[str] = Field(..., description="List of jargon words to define (max 20).")
    profile: str = Field(default="adhd", description="Cognitive profile for definition complexity.")
    context: str = Field(default="", description="Optional surrounding sentence for context.")


class JargonResponse(BaseModel):
    """Response from the /jargon endpoint."""
    definitions: dict[str, str] = Field(default={}, description="Map of word → plain-English definition.")
    used_ai: bool = Field(default=False, description="Whether OpenAI produced the definitions.")


class SummarizeRequest(BaseModel):
    """Request body for the /summarize endpoint."""
    text: str = Field(..., min_length=50, description="Page text to summarize (first 4000 chars used).")
    profile: str = Field(default="adhd", description="Cognitive profile for summary complexity tuning.")


class SummarizeResponse(BaseModel):
    """Response from the /summarize endpoint."""
    bullets: list[str] = Field(default=[], description="3 plain-English bullet summaries.")
    used_ai: bool = Field(default=False, description="Whether OpenAI produced the summary.")
    source: str = Field(default="fallback", description="'openai' or 'fallback'.")


class ErrorResponse(BaseModel):
    """Standard error response body.

    Attributes:
        error: Human-readable error message.
        detail: Optional detailed error information.
    """
    error: str = Field(
        ...,
        description="Human-readable error message."
    )
    detail: Optional[str] = Field(
        default=None,
        description="Optional detailed error information for debugging."
    )
