"""
Glide — Cognitive Accessibility Engine
OpenAI Client: Selective AI text simplification, mission planning, and alt-text.

Law #6: Cloud AI is called only when the FK grade exceeds the 8th-grade target band.
Law #11: Every remote call has safe fallbacks.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import uuid
from typing import Optional

import httpx

try:
    from .gemini_client import GeminiClient
except ImportError:
    from gemini_client import GeminiClient

logger = logging.getLogger("glide.openai")

OPENAI_TEXT_MODEL: str = os.getenv("OPENAI_TEXT_MODEL", "gpt-4o-mini")
OPENAI_VISION_MODEL: str = os.getenv("OPENAI_VISION_MODEL", OPENAI_TEXT_MODEL)
OPENAI_CHAT_API_URL: str = "https://api.openai.com/v1/chat/completions"
OPENAI_TEMPERATURE: float = 0.3
OPENAI_MAX_TOKENS: int = 4096
REQUEST_TIMEOUT_SECONDS: float = 30.0
RETRY_DELAYS_SECONDS: tuple[float, ...] = (0.8, 1.6)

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

TOKEN_PRESERVATION_INSTRUCTION: str = (
    "If the text includes tokens such as GLIDE_EMAIL_1 or GLIDE_URL_1, keep those tokens "
    "exactly unchanged in the output."
)

REDACTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("URL", re.compile(r"\b(?:https?://|www\.)\S+\b", re.IGNORECASE)),
    (
        "EMAIL",
        re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE),
    ),
    ("PHONE", re.compile(r"(?<!\w)(?:\+?\d[\d().\-\s]{7,}\d)")),
    ("ID", re.compile(r"\b\d{6,}\b")),
)


class OpenAIClient:
    """Client for OpenAI-powered text simplification, mission planning, and alt text."""

    def __init__(self, api_key: Optional[str] = None) -> None:
        self.api_key: Optional[str] = api_key or os.getenv("OPENAI_API_KEY")
        self.provider: str = "openai"
        self.gemini_fallback: GeminiClient | None = None
        self.available: bool = bool(
            self.api_key and self.api_key != "your_openai_api_key_here"
        )

        gemini_key = os.getenv("GEMINI_API_KEY")
        if gemini_key and gemini_key != "your_gemini_api_key_here":
            try:
                self.gemini_fallback = GeminiClient(gemini_key)
            except Exception as exc:
                logger.warning("Gemini fallback init failed: %s", exc)
                self.gemini_fallback = None

        if self.available:
            logger.info(
                "OpenAI client initialized with model=%s vision_model=%s",
                OPENAI_TEXT_MODEL,
                OPENAI_VISION_MODEL,
            )
        else:
            logger.warning("OpenAI API key not configured — cloud AI features unavailable")

    async def simplify(self, text: str, profile: str = "adhd") -> tuple[str, int]:
        """Simplify text using OpenAI for cognitive accessibility."""
        if not self.available:
            logger.warning("OpenAI unavailable — returning original text")
            return text, 0

        if not text or not text.strip():
            return text, 0

        try:
            redacted_text, replacements, redaction_count = self._redact_sensitive_text(text)
            payload = {
                "model": OPENAI_TEXT_MODEL,
                "messages": [
                    {"role": "system", "content": self._build_system_prompt(profile)},
                    {"role": "user", "content": redacted_text},
                ],
                "temperature": OPENAI_TEMPERATURE,
                "max_tokens": min(OPENAI_MAX_TOKENS, 1200),
            }
            response = await self._post_chat_completion(payload)
            if response.status_code != 200:
                logger.error("OpenAI simplify error %s: %s", response.status_code, response.text[:300])
                return await self._fallback_simplify(text, profile)

            simplified = self._extract_openai_text(response.json())
            if not simplified:
                return await self._fallback_simplify(text, profile)

            simplified = self._restore_sensitive_text(simplified, replacements)
            logger.info(
                "Text simplified for %s via OpenAI: %s → %s chars (%s redactions)",
                profile,
                len(text),
                len(simplified),
                redaction_count,
            )
            return simplified, redaction_count
        except Exception as exc:
            logger.error("OpenAI simplify failed: %s", exc)
            return await self._fallback_simplify(text, profile)

    async def generate_alttext(
        self,
        image_url: str,
        context: str = "",
        profile: str = "adhd",
    ) -> tuple[str, str, float]:
        """Generate cognitively accessible alt text from an image URL."""
        if not self.available or not image_url.strip():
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

        payload = {
            "model": OPENAI_VISION_MODEL,
            "messages": [
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "Describe this image for cognitively accessible alt text."},
                        {"type": "image_url", "image_url": {"url": image_url, "detail": "low"}},
                    ],
                },
            ],
            "temperature": 0.2,
            "max_tokens": 220,
        }

        try:
            response = await self._post_chat_completion(payload)
            if response.status_code != 200:
                logger.warning("OpenAI vision error %s", response.status_code)
                return await self._fallback_alttext(image_url, context, profile)

            raw_text = self._extract_openai_text(response.json()) or ""
            lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
            alt_text = lines[0][:125] if lines else "Image"
            long_desc = lines[1] if len(lines) > 1 else ""
            confidence = 1.0 if len(alt_text) > 5 else 0.5
            return alt_text, long_desc, confidence
        except Exception as exc:
            logger.error("OpenAI alt-text failed: %s", exc)
            return await self._fallback_alttext(image_url, context, profile)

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
        """Plan the best visible UI path for a user goal using OpenAI."""
        if not self.available:
            return self._empty_mission_plan()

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
                "You are operating in a grounded AI pipeline with these phases:\n"
                "1. Observe the current website/page from the screenshot and structured metadata.\n"
                "2. Understand the user's goal in plain language.\n"
                "3. Match the goal to the visible numbered candidates.\n"
                "4. Return the safest visible step sequence.\n"
                "Reason in this exact order:\n"
                "1. Identify what website/app this is and what kind of page the user is on.\n"
                "2. Understand the user's task in plain language.\n"
                "3. Analyze the visible sections, controls, screenshot, and current page state.\n"
                "4. Choose the safest visible step sequence.\n"
                f"Profile guidance: {profile_instruction}\n"
                "Rules:\n"
                "- intent must be one of: upload, search, pay, watch, login, download, share, create, open, edit, delete, fill, general.\n"
                "- selected_indices must refer to the numbered boxes visible in the annotated screenshot.\n"
                "- selected_ids must only contain ids from the provided candidates.\n"
                "- Choose at most 4 ids in execution order.\n"
                "- Prefer selected_indices when the screenshot is available so the plan is visually grounded.\n"
                "- Avoid generic layout toggles unless the mission truly needs them.\n"
                "- Prefer toolbar/menu actions for create/upload/share/download tasks.\n"
                "- Prefer selectable rows/tiles/items for open/edit/delete tasks.\n"
                "- Reject content cards, recommended posts, repeated tiles, and feed items for command-first tasks unless the task is explicitly watch/open.\n"
                "- On video platforms, upload/create tasks should prefer Create/Upload/Studio controls, not recommended video cards or titles.\n"
                "- confidence must be a number from 0.0 to 1.0 based on how sure you are the visible step sequence is correct.\n"
                "- Keep task_summary, page_analysis, next_step, and reasoning to one short sentence each.\n\n"
                f"{TOKEN_PRESERVATION_INSTRUCTION}\n\n"
                f"Input JSON:\n{redacted_payload}"
            )

            user_content: list[dict] = [{"type": "text", "text": prompt}]
            if annotated_screenshot:
                user_content.append({
                    "type": "image_url",
                    "image_url": {
                        "url": annotated_screenshot,
                        "detail": "high",
                    },
                })

            payload = {
                "model": OPENAI_VISION_MODEL if annotated_screenshot else OPENAI_TEXT_MODEL,
                "messages": [
                    {"role": "system", "content": "Return only valid JSON that matches the schema."},
                    {"role": "user", "content": user_content},
                ],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {
                        "name": "mission_plan",
                        "strict": True,
                        "schema": self._mission_schema(),
                    },
                },
                "temperature": 0.2,
                "max_tokens": 420,
            }

            response = await self._post_chat_completion(payload)
            if response.status_code != 200:
                logger.warning("OpenAI mission planner error %s: %s", response.status_code, response.text[:240])
                return await self._fallback_mission_plan(
                    mission=mission,
                    profile=profile,
                    domain=domain,
                    url=url,
                    site_name=site_name,
                    site_type=site_type,
                    page_title=page_title,
                    page_summary=page_summary,
                    visible_sections=visible_sections,
                    top_controls=top_controls,
                    page_signals=page_signals,
                    viewport_width=viewport_width,
                    viewport_height=viewport_height,
                    annotated_screenshot=annotated_screenshot,
                    candidates=candidates,
                )

            raw_text = self._extract_openai_text(response.json()) or ""
            raw_text = self._restore_sensitive_text(raw_text, replacements)
            parsed = self._extract_json_object(raw_text)
            if not parsed:
                return await self._fallback_mission_plan(
                    mission=mission,
                    profile=profile,
                    domain=domain,
                    url=url,
                    site_name=site_name,
                    site_type=site_type,
                    page_title=page_title,
                    page_summary=page_summary,
                    visible_sections=visible_sections,
                    top_controls=top_controls,
                    page_signals=page_signals,
                    viewport_width=viewport_width,
                    viewport_height=viewport_height,
                    annotated_screenshot=annotated_screenshot,
                    candidates=candidates,
                )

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
            logger.error("OpenAI mission planning failed: %s", exc)
            return await self._fallback_mission_plan(
                mission=mission,
                profile=profile,
                domain=domain,
                url=url,
                site_name=site_name,
                site_type=site_type,
                page_title=page_title,
                page_summary=page_summary,
                visible_sections=visible_sections,
                top_controls=top_controls,
                page_signals=page_signals,
                viewport_width=viewport_width,
                viewport_height=viewport_height,
                annotated_screenshot=annotated_screenshot,
                candidates=candidates,
            )

    async def _post_chat_completion(self, payload: dict) -> httpx.Response:
        """POST to OpenAI chat completions with light retry handling."""
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "X-Client-Request-Id": str(uuid.uuid4()),
        }

        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            last_response: Optional[httpx.Response] = None
            for attempt in range(len(RETRY_DELAYS_SECONDS) + 1):
                response = await client.post(OPENAI_CHAT_API_URL, json=payload, headers=headers)
                last_response = response
                if response.status_code not in {408, 409, 429, 500, 502, 503, 504}:
                    return response
                if attempt >= len(RETRY_DELAYS_SECONDS):
                    return response
                await asyncio.sleep(RETRY_DELAYS_SECONDS[attempt])

            if last_response is None:
                raise RuntimeError("OpenAI request did not return a response.")
            return last_response

    async def _chat(self, prompt: str, max_tokens: int = 300) -> str | None:
        """Simple single-turn chat convenience wrapper for short prompt→text calls.

        Args:
            prompt: The user prompt string.
            max_tokens: Maximum tokens in the response.

        Returns:
            Stripped response text, or None on failure.
        """
        try:
            payload = {
                "model": self.model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": max_tokens,
                "temperature": 0.3,
            }
            response = await self._post_chat_completion(payload)
            if not response.ok:
                return None
            data = response.json()
            return data["choices"][0]["message"]["content"].strip()
        except Exception:
            return None

    @staticmethod
    def _mission_schema() -> dict:
        return {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "site_name": {"type": "string"},
                "site_type": {"type": "string"},
                "task_summary": {"type": "string"},
                "page_analysis": {"type": "string"},
                "intent": {
                    "type": "string",
                    "enum": [
                        "upload", "search", "pay", "watch", "login", "download",
                        "share", "create", "open", "edit", "delete", "fill", "general",
                    ],
                },
                "selected_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "maxItems": 4,
                },
                "selected_indices": {
                    "type": "array",
                    "items": {"type": "integer"},
                    "maxItems": 4,
                },
                "confidence": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 1,
                },
                "next_step": {"type": "string"},
                "reasoning": {"type": "string"},
            },
            "required": [
                "site_name",
                "site_type",
                "task_summary",
                "page_analysis",
                "intent",
                "selected_indices",
                "selected_ids",
                "confidence",
                "next_step",
                "reasoning",
            ],
        }

    @staticmethod
    def _empty_mission_plan() -> dict:
        return {
            "intent": "general",
            "site_name": "",
            "site_type": "",
            "task_summary": "",
            "page_analysis": "",
            "selected_indices": [],
            "selected_ids": [],
            "confidence": 0.0,
            "next_step": "",
            "reasoning": "",
            "used_ai": False,
        }

    async def _fallback_simplify(self, text: str, profile: str) -> tuple[str, int]:
        if self.gemini_fallback and self.gemini_fallback.available:
            logger.info("Falling back to Gemini for text simplification")
            return await self.gemini_fallback.simplify(text, profile)
        return text, 0

    async def _fallback_alttext(
        self,
        image_url: str,
        context: str,
        profile: str,
    ) -> tuple[str, str, float]:
        if self.gemini_fallback and self.gemini_fallback.available:
            logger.info("Falling back to Gemini for alt text")
            return await self.gemini_fallback.generate_alttext(image_url, context, profile)
        return "Image", "", 0.0

    async def _fallback_mission_plan(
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
        if self.gemini_fallback and self.gemini_fallback.available:
            logger.info("Falling back to Gemini for mission planning")
            plan = await self.gemini_fallback.plan_mission(
                mission=mission,
                profile=profile,
                domain=domain,
                url=url,
                site_name=site_name,
                site_type=site_type,
                page_title=page_title,
                page_summary=page_summary,
                visible_sections=visible_sections,
                top_controls=top_controls,
                page_signals=page_signals,
                viewport_width=viewport_width,
                viewport_height=viewport_height,
                annotated_screenshot=annotated_screenshot,
                candidates=candidates,
            )
            return plan
        return self._empty_mission_plan()

    @staticmethod
    def _build_system_prompt(profile: str) -> str:
        profile_instruction = PROFILE_PROMPTS.get(profile, PROFILE_PROMPTS["adhd"])
        return "\n\n".join(
            [BASE_SYSTEM_PROMPT, profile_instruction, TOKEN_PRESERVATION_INSTRUCTION]
        )

    @staticmethod
    def _redact_sensitive_text(text: str) -> tuple[str, dict[str, str], int]:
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
        restored_text = text
        for token, original in replacements.items():
            restored_text = restored_text.replace(token, original)
        return restored_text

    @staticmethod
    def _extract_openai_text(response_data: dict) -> Optional[str]:
        try:
            choices = response_data.get("choices", [])
            if not choices:
                return None
            message = choices[0].get("message", {})
            content = message.get("content", "")
            if isinstance(content, str):
                return content.strip()
            if isinstance(content, list):
                text_parts: list[str] = []
                for item in content:
                    if isinstance(item, dict):
                        if item.get("type") == "text":
                            text_value = item.get("text", "")
                            if isinstance(text_value, dict):
                                text_parts.append(str(text_value.get("value", "")))
                            else:
                                text_parts.append(str(text_value))
                joined = "\n".join(part for part in text_parts if part).strip()
                return joined or None
            return None
        except (IndexError, KeyError, AttributeError, TypeError) as exc:
            logger.error("Failed to extract text from OpenAI response: %s", exc)
            return None

    @staticmethod
    def _extract_json_object(text: str) -> Optional[dict]:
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
