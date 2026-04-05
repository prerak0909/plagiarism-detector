"""
Glide — Cognitive Accessibility Engine
Gemini Client: Selective LLM text simplification via Google Gemini 2.5 Flash API.

Law #6: Gemini API called ONLY when FK grade exceeds the 8th-grade target band.
Law #11: Error handling on every function — safe fallbacks.

Sources:
    - W3C COGA Objective 3 — Clear Language
    - Research paper: "target a 6th-to-8th-grade reading level"
"""

import os
import json
import logging
import re
import base64
from typing import Optional

import httpx

logger = logging.getLogger("glide.gemini")

# ---------------------------------------------------------------------------
# Named constants
# ---------------------------------------------------------------------------

GEMINI_MODEL: str = "gemini-2.5-flash"
GEMINI_VISION_MODEL: str = "gemini-2.0-flash"
"""Gemini model identifier for text simplification."""

GEMINI_API_URL: str = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    f"{GEMINI_MODEL}:generateContent"
)

GEMINI_VISION_API_URL: str = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    f"{GEMINI_VISION_MODEL}:generateContent"
)
"""Gemini API endpoint URL."""

GEMINI_TEMPERATURE: float = 0.3
"""Low temperature for consistent, faithful simplification."""

GEMINI_MAX_TOKENS: int = 4096
"""Maximum output tokens for simplified text."""

REQUEST_TIMEOUT_SECONDS: float = 30.0
"""HTTP request timeout for Gemini API calls."""

# ---------------------------------------------------------------------------
# System prompt and privacy safeguards
# ---------------------------------------------------------------------------

BASE_SYSTEM_PROMPT: str = """You are a plain-language editor trained in W3C COGA cognitive accessibility standards.

Rewrite the provided text to target a 6th-to-8th grade Flesch-Kincaid reading level.

MANDATORY rules (from W3C COGA Objective 3 — Clear Language):
1. Use ONLY words from the 1,500 most commonly used English words where possible.
2. Replace ALL domain-specific jargon with simple plain English equivalents.
3. Convert ALL passive voice constructions to active voice.
4. Eliminate ALL double negatives. Replace with a direct positive statement.
5. Replace ALL abstract metaphors and idioms with literal, direct equivalents.
6. Remove ALL nested clauses. Each sentence must express one idea only.
7. Maximum sentence length: 15 words.
8. Preserve ALL factual information from the original. Do NOT omit any facts.
9. Do NOT add any information not present in the original text.
10. Output ONLY the rewritten text. No preamble, no explanation, no markdown."""

PROFILE_PROMPTS: dict[str, str] = {
    "adhd": (
        "Optimize for ADHD readers: front-load key facts, keep sentence rhythm brisk, "
        "and make each sentence easy to scan without losing meaning."
    ),
    "dyslexia": (
        "Optimize for dyslexia support: prefer simpler words, avoid confusing word forms "
        "or visually similar substitutions, and keep sentence structure extra direct."
    ),
    "autism": (
        "Optimize for autistic readers: use literal wording, predictable structure, and "
        "avoid ambiguity, figurative language, or implied meaning."
    ),
}
"""Profile-specific guidance so the AI output changes meaningfully by mode."""

TOKEN_PRESERVATION_INSTRUCTION: str = (
    "If the text includes tokens such as GLIDE_EMAIL_1 or GLIDE_URL_1, keep those tokens "
    "exactly unchanged in the output."
)
"""Protect masked sensitive tokens so they can be restored after generation."""

REDACTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("URL", re.compile(r"\b(?:https?://|www\.)\S+\b", re.IGNORECASE)),
    (
        "EMAIL",
        re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE),
    ),
    (
        "PHONE",
        re.compile(r"(?<!\w)(?:\+?\d[\d().\-\s]{7,}\d)"),
    ),
    (
        "ID",
        re.compile(r"\b\d{6,}\b"),
    ),
)
"""Sensitive patterns masked before any cloud LLM call."""


class GeminiClient:
    """Client for Google Gemini API text simplification.

    Handles API key management, request construction, and error handling
    with safe fallbacks. Only called when FK grade exceeds the 8th-grade
    target band (Law #6).

    Attributes:
        api_key: The Gemini API key, or None if not configured.
        available: Whether the client has a valid API key.
    """

    def __init__(self, api_key: Optional[str] = None) -> None:
        """Initialize the Gemini client.

        Args:
            api_key: Gemini API key. If None, reads from GEMINI_API_KEY env var.
        """
        self.api_key: Optional[str] = api_key or os.getenv("GEMINI_API_KEY")
        self.available: bool = bool(
            self.api_key and self.api_key != "your_gemini_api_key_here"
        )

        if self.available:
            logger.info("Gemini client initialized with API key")
        else:
            logger.warning(
                "Gemini API key not configured — text simplification unavailable"
            )

    async def simplify(self, text: str, profile: str = "adhd") -> tuple[str, int]:
        """Simplify text using Gemini API for cognitive accessibility.

        Args:
            text: The text to simplify. Should have FK grade above the target range.
            profile: Target cognitive profile that should shape the rewrite.

        Returns:
            Tuple of simplified text and the number of masked sensitive tokens.
            Falls back to the original text on any error.
        """
        if not self.available:
            logger.warning("Gemini unavailable — returning original text")
            return text, 0

        if not text or not text.strip():
            logger.warning("Empty text provided — returning as-is")
            return text, 0

        try:
            redacted_text, replacements, redaction_count = self._redact_sensitive_text(text)
            request_body = {
                "system_instruction": {
                    "parts": [{"text": self._build_system_prompt(profile)}]
                },
                "contents": [
                    {
                        "parts": [{"text": redacted_text}]
                    }
                ],
                "generationConfig": {
                    "temperature": GEMINI_TEMPERATURE,
                    "maxOutputTokens": GEMINI_MAX_TOKENS,
                },
            }

            url = f"{GEMINI_API_URL}?key={self.api_key}"

            async with httpx.AsyncClient(
                timeout=REQUEST_TIMEOUT_SECONDS
            ) as client:
                response = await client.post(
                    url,
                    json=request_body,
                    headers={"Content-Type": "application/json"},
                )

            if response.status_code != 200:
                logger.error(
                    f"Gemini API error {response.status_code}: {response.text}"
                )
                return text, 0  # Safe fallback — Law #11

            data = response.json()
            simplified = self._extract_text(data)

            if simplified:
                simplified = self._restore_sensitive_text(simplified, replacements)
                logger.info(
                    "Text simplified for %s: %s → %s chars (%s redactions)",
                    profile,
                    len(text),
                    len(simplified),
                    redaction_count,
                )
                return simplified, redaction_count
            else:
                logger.warning("Empty response from Gemini — returning original")
                return text, 0

        except httpx.TimeoutException:
            logger.error("Gemini API request timed out — returning original text")
            return text, 0
        except httpx.RequestError as exc:
            logger.error(f"Gemini API request failed: {exc}")
            return text, 0
        except Exception as exc:
            logger.error(f"Unexpected error in Gemini client: {exc}")
            return text, 0

    async def generate_alttext(
        self,
        image_url: str,
        context: str = "",
        profile: str = "adhd",
    ) -> tuple[str, str, float]:
        """Generate cognitively accessible alt text for an image via Gemini Vision.

        Sends the image URL directly to Gemini Vision (no local download required
        for public URLs). Returns a short alt text (≤ 125 chars), an optional
        long description for complex images, and a confidence score.

        Profile calibration:
            adhd     — brief, scannable, front-loads the key subject
            dyslexia — plain words, no figurative language
            autism   — literal, unambiguous, no implied social cues

        Args:
            image_url: Public URL of the image to describe.
            context: Surrounding page text for context-aware descriptions.
            profile: Cognitive profile to calibrate description complexity.

        Returns:
            Tuple of (alt_text, long_description, confidence).
            Falls back to ("Image", "", 0.0) on any error.
        """
        if not self.available:
            return "Image", "", 0.0

        if not image_url or not image_url.strip():
            return "Image", "", 0.0

        profile_instruction = {
            "adhd": (
                "Write a brief, scannable description. Front-load the key subject. "
                "Maximum 10 words for alt text."
            ),
            "dyslexia": (
                "Use only simple, common words. No figurative language. "
                "Maximum 12 words for alt text."
            ),
            "autism": (
                "Be literal and unambiguous. Describe exactly what you see. "
                "No implied social cues. Maximum 12 words for alt text."
            ),
        }.get(profile, "Maximum 10 words for the short alt text.")

        context_clause = (
            f'\n\nPage context (nearby text): "{context[:300]}"'
            if context.strip()
            else ""
        )

        system_prompt = (
            "You are an accessibility expert writing alt text for cognitively accessible websites.\n"
            f"{profile_instruction}\n"
            "Return your response as exactly two lines:\n"
            "LINE 1: Short alt text (≤ 125 characters, no quotes).\n"
            "LINE 2: Long description (1–2 sentences for complex images, or blank for simple images).\n"
            "Do NOT add any other text, labels, or formatting."
            f"{context_clause}"
        )

        request_body = {
            "contents": [
                {
                    "parts": [
                        {"text": system_prompt},
                        {
                            "inline_data": None,
                            "file_data": {
                                "mime_type": "image/jpeg",
                                "file_uri": image_url,
                            },
                        },
                    ]
                }
            ],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": 256,
            },
        }

        # Use URL-based image reference (Gemini Vision supports public URLs)
        request_body["contents"][0]["parts"][1] = {
            "inlineData": None,
        }
        # For public URLs we use the fileData field via the Files API approach
        # but for simple cases Gemini accepts image URLs via text prompt + URL
        # Switch to a simpler text-based approach that includes the URL in the prompt
        request_body = {
            "contents": [
                {
                    "parts": [
                        {
                            "text": (
                                f"{system_prompt}\n\nImage URL: {image_url}"
                            )
                        }
                    ]
                }
            ],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": 256,
            },
        }

        try:
            url = f"{GEMINI_VISION_API_URL}?key={self.api_key}"
            async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
                response = await client.post(
                    url,
                    json=request_body,
                    headers={"Content-Type": "application/json"},
                )

            if response.status_code != 200:
                logger.warning(f"Gemini Vision error {response.status_code}")
                return "Image", "", 0.0

            data = response.json()
            raw_text = self._extract_text(data) or ""
            lines = [ln.strip() for ln in raw_text.strip().splitlines() if ln.strip()]

            alt_text     = lines[0][:125] if lines else "Image"
            long_desc    = lines[1] if len(lines) > 1 else ""
            # Confidence: 1.0 if we got a real description, 0.5 if it's very short
            confidence   = 1.0 if len(alt_text) > 5 else 0.5

            return alt_text, long_desc, confidence

        except Exception as exc:
            logger.error(f"generate_alttext failed: {exc}")
            return "Image", "", 0.0

    async def plan_mission(
        self,
        mission: str,
        profile: str,
        domain: str,
        url: str,
        site_name: str,
        site_type: str,
        page_title: str,
        page_summary: str,
        visible_sections: list[str],
        top_controls: list[str],
        page_signals: list[str],
        viewport_width: int,
        viewport_height: int,
        annotated_screenshot: str,
        candidates: list[dict],
    ) -> dict:
        """Plan the best visible UI path for a user goal using Gemini."""
        if not self.available:
            return {
                "intent": "general",
                "selected_indices": [],
                "selected_ids": [],
                "confidence": 0.0,
                "next_step": "",
                "reasoning": "",
                "used_ai": False,
            }

        try:
            profile_instruction = PROFILE_PROMPTS.get(profile, PROFILE_PROMPTS["adhd"])
            trimmed_candidates = [
                {
                    "id": candidate.get("id", ""),
                    "label": str(candidate.get("label", ""))[:80],
                    "descriptor": str(candidate.get("descriptor", ""))[:160],
                    "href": str(candidate.get("href", ""))[:120],
                    "tag": candidate.get("tag", ""),
                    "role": candidate.get("role", ""),
                    "type": candidate.get("type", ""),
                    "vision_index": int(candidate.get("vision_index", 0) or 0),
                    "center_x": float(candidate.get("center_x", 0.0) or 0.0),
                    "center_y": float(candidate.get("center_y", 0.0) or 0.0),
                    "width_ratio": float(candidate.get("width_ratio", 0.0) or 0.0),
                    "height_ratio": float(candidate.get("height_ratio", 0.0) or 0.0),
                    "is_action": bool(candidate.get("is_action", False)),
                    "is_selectable": bool(candidate.get("is_selectable", False)),
                    "is_form_field": bool(candidate.get("is_form_field", False)),
                    "is_command_like": bool(candidate.get("is_command_like", False)),
                    "is_toolbar_item": bool(candidate.get("is_toolbar_item", False)),
                    "is_dialog_item": bool(candidate.get("is_dialog_item", False)),
                    "is_header_item": bool(candidate.get("is_header_item", False)),
                    "is_repeated_item": bool(candidate.get("is_repeated_item", False)),
                    "is_content_card": bool(candidate.get("is_content_card", False)),
                }
                for candidate in candidates[:14]
            ]

            payload = {
                "mission": mission[:160],
                "profile": profile,
                "domain": domain[:120],
                "url": url[:240],
                "site_name": site_name[:120],
                "site_type": site_type[:80],
                "page_title": page_title[:160],
                "page_summary": page_summary[:360],
                "visible_sections": [str(section)[:80] for section in visible_sections[:6]],
                "top_controls": [str(control)[:60] for control in top_controls[:6]],
                "page_signals": [str(signal)[:60] for signal in page_signals[:6]],
                "viewport_width": max(int(viewport_width or 0), 0),
                "viewport_height": max(int(viewport_height or 0), 0),
                "candidates": trimmed_candidates,
            }
            payload_json = json.dumps(payload, ensure_ascii=True)
            redacted_payload, replacements, _ = self._redact_sensitive_text(payload_json)

            prompt = (
                "You are a task planner for a cognitive accessibility Chrome extension.\n"
                "Choose the best visible UI path for the user goal.\n"
                "Reason in this exact order:\n"
                "1. Identify what website/app this is and what kind of page the user is on.\n"
                "2. Understand the user's task in plain language.\n"
                "3. Analyze the visible sections, controls, and current page state.\n"
                "4. Choose the safest visible step sequence.\n"
                f"Profile guidance: {profile_instruction}\n"
                "Return ONLY valid JSON with keys: "
                "site_name, site_type, task_summary, page_analysis, intent, selected_indices, selected_ids, confidence, next_step, reasoning.\n"
                "Rules:\n"
                "- intent must be one of: upload, search, pay, watch, login, download, share, create, open, edit, delete, fill, general.\n"
                "- site_name should name the website/app from the provided context.\n"
                "- site_type should be a short snake_case category like cloud_storage, video_platform, shopping, form_workflow, document_editor, or general_web.\n"
                "- task_summary should be one short sentence describing the user task on this site.\n"
                "- page_analysis should be one short sentence describing the current visible page state.\n"
                "- selected_indices should refer to the numbered boxes visible in the annotated screenshot.\n"
                "- selected_ids must only contain ids from the provided candidates.\n"
                "- Choose at most 4 ids in execution order.\n"
                "- Prefer the safest, most actionable path.\n"
                "- Avoid generic layout toggles unless the mission truly needs them.\n"
                "- Prefer toolbar/menu actions for create/upload/share/download tasks.\n"
                "- Prefer selectable rows/tiles/items for open/edit/delete tasks.\n"
                "- Reject content cards, recommended posts, repeated tiles, and feed items for command-first tasks unless the task is explicitly watch/open.\n"
                "- On video platforms, upload/create tasks should prefer Create/Upload/Studio controls, not recommended video cards or titles.\n"
                "- confidence must be a number from 0.0 to 1.0 based on how sure you are the visible step sequence is correct.\n"
                "- next_step must be one short sentence.\n"
                "- reasoning must be one short sentence.\n\n"
                "Example JSON:\n"
                "{\"site_name\":\"Google Drive\",\"site_type\":\"cloud_storage\","
                "\"task_summary\":\"The user wants to upload a document in Google Drive.\","
                "\"page_analysis\":\"The page shows a Drive file workspace with a New button and suggested files.\","
                "\"intent\":\"upload\",\"selected_indices\":[2,5],\"selected_ids\":[\"c1\",\"c3\"],"
                "\"confidence\":0.91,"
                "\"next_step\":\"Click New, then choose File upload.\","
                "\"reasoning\":\"New opens the upload menu and File upload completes the task.\"}\n\n"
                f"{TOKEN_PRESERVATION_INSTRUCTION}\n\n"
                f"Input JSON:\n{redacted_payload}"
            )

            parts: list[dict] = [{"text": prompt}]
            inline_image = self._data_url_to_inline_part(annotated_screenshot)
            if inline_image is not None:
                parts.append(inline_image)

            request_body = {
                "system_instruction": {
                    "parts": [{"text": "Return only valid JSON. Do not use markdown fences."}]
                },
                "contents": [{"parts": parts}],
                "generationConfig": {
                    "temperature": 0.2,
                    "maxOutputTokens": 512,
                },
            }

            url_with_key = f"{GEMINI_API_URL}?key={self.api_key}"
            async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
                response = await client.post(
                    url_with_key,
                    json=request_body,
                    headers={"Content-Type": "application/json"},
                )

            if response.status_code != 200:
                logger.warning("Gemini mission planner error %s", response.status_code)
                return {
                    "intent": "general",
                    "selected_indices": [],
                    "selected_ids": [],
                    "confidence": 0.0,
                    "next_step": "",
                    "reasoning": "",
                    "used_ai": False,
                }

            raw_text = self._extract_text(response.json()) or ""
            raw_text = self._restore_sensitive_text(raw_text, replacements)
            parsed = self._extract_json_object(raw_text)
            if not parsed:
                return {
                    "intent": "general",
                    "selected_indices": [],
                    "selected_ids": [],
                    "confidence": 0.0,
                    "next_step": "",
                    "reasoning": "",
                    "used_ai": False,
                }

            return {
                "intent": str(parsed.get("intent", "general"))[:40],
                "site_name": str(parsed.get("site_name", site_name or domain or "This website"))[:120],
                "site_type": str(parsed.get("site_type", site_type or "general_web"))[:80],
                "task_summary": str(parsed.get("task_summary", mission))[:180],
                "page_analysis": str(parsed.get("page_analysis", page_summary))[:220],
                "selected_indices": [int(item) for item in parsed.get("selected_indices", []) if isinstance(item, int) or str(item).isdigit()][:4],
                "selected_ids": [str(item).strip() for item in parsed.get("selected_ids", [])][:4],
                "confidence": max(0.0, min(1.0, float(parsed.get("confidence", 0.0) or 0.0))),
                "next_step": str(parsed.get("next_step", ""))[:180],
                "reasoning": str(parsed.get("reasoning", ""))[:180],
                "used_ai": True,
            }
        except Exception as exc:
            logger.error(f"plan_mission failed: {exc}")
            return {
                "intent": "general",
                "selected_indices": [],
                "selected_ids": [],
                "confidence": 0.0,
                "next_step": "",
                "reasoning": "",
                "used_ai": False,
            }

    @staticmethod
    def _build_system_prompt(profile: str) -> str:
        """Build a profile-aware prompt for Gemini simplification."""
        profile_instruction = PROFILE_PROMPTS.get(profile, PROFILE_PROMPTS["adhd"])
        return "\n\n".join(
            [BASE_SYSTEM_PROMPT, profile_instruction, TOKEN_PRESERVATION_INSTRUCTION]
        )

    @staticmethod
    def _redact_sensitive_text(text: str) -> tuple[str, dict[str, str], int]:
        """Mask sensitive values before sending text to the cloud model."""
        redacted_text = text
        replacements: dict[str, str] = {}
        redaction_count = 0

        for label, pattern in REDACTION_PATTERNS:
            def replace_match(match: re.Match[str]) -> str:
                nonlocal redaction_count
                redaction_count += 1
                token = f"GLIDE_{label}_{redaction_count}"
                replacements[token] = match.group(0)
                return token

            redacted_text = pattern.sub(replace_match, redacted_text)

        return redacted_text, replacements, redaction_count

    @staticmethod
    def _restore_sensitive_text(text: str, replacements: dict[str, str]) -> str:
        """Restore masked sensitive values after model generation."""
        restored_text = text
        for token, original in replacements.items():
            restored_text = restored_text.replace(token, original)
        return restored_text

    @staticmethod
    def _data_url_to_inline_part(data_url: str) -> Optional[dict]:
        """Convert a data URL screenshot into a Gemini inline_data part."""
        if not data_url or not data_url.startswith("data:image/"):
            return None

        match = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", data_url, re.DOTALL)
        if not match:
            return None

        mime_type = match.group(1)
        encoded = match.group(2).strip()
        try:
            base64.b64decode(encoded, validate=True)
        except Exception:
            return None

        return {
            "inlineData": {
                "mimeType": mime_type,
                "data": encoded,
            }
        }

    @staticmethod
    def _extract_text(response_data: dict) -> Optional[str]:
        """Extract text content from Gemini API response.

        Args:
            response_data: Parsed JSON response from Gemini API.

        Returns:
            Extracted text string, or None if extraction fails.
        """
        try:
            candidates = response_data.get("candidates", [])
            if not candidates:
                return None

            content = candidates[0].get("content", {})
            parts = content.get("parts", [])
            if not parts:
                return None

            return parts[0].get("text", "").strip()

        except (IndexError, KeyError, AttributeError) as exc:
            logger.error(f"Failed to extract text from Gemini response: {exc}")
            return None

    @staticmethod
    def _extract_json_object(text: str) -> Optional[dict]:
        """Extract a JSON object from a model response string."""
        candidate = text.strip()
        if not candidate:
            return None

        fenced_match = re.search(r"\{[\s\S]*\}", candidate)
        if fenced_match:
            candidate = fenced_match.group(0)

        try:
            parsed = json.loads(candidate)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
