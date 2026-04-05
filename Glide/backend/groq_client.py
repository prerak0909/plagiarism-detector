"""
Glide — Cognitive Accessibility Engine
Groq AI Client: Ultra-high-speed text simplification and general LLM redundancy.

Law #11: Every remote call has safe fallbacks.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any, Dict, List, Optional

import httpx

logger = logging.getLogger("glide.groq")

GROQ_BASE_URL: str = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS: Dict[str, str] = {
    "llama3-70b": "llama-3.3-70b-versatile",
    "llama3-8b": "llama-3.1-8b-instant",
    "mixtral-8x7b": "mixtral-8x7b-32768",
}
DEFAULT_GROQ_MODEL: str = GROQ_MODELS["llama3-70b"]
REQUEST_TIMEOUT_SECONDS: float = 20.0 # Groq is fast, so lower timeout

class GroqClient:
    """Client for Groq AI providing high-speed text simplification."""

    def __init__(self, api_key: Optional[str] = None) -> None:
        self.api_key: Optional[str] = api_key or os.getenv("GROQ_API_KEY")
        self.provider: str = "groq"
        self.available: bool = bool(self.api_key and len(self.api_key) > 10)
        
        if not self.available:
            logger.warning("Groq AI Client initialized without valid API key.")

    async def chat_completion(
        self,
        messages: List[Dict[str, str]],
        model: Optional[str] = None,
        temperature: float = 0.3,
        max_tokens: int = 1000,
        stream: bool = False,
    ) -> Optional[str]:
        """Perform a chat completion request to Groq AI.

        Args:
            messages: List of message objects.
            model: Model name (defaults to 'llama-3.1-70b-versatile').
            temperature: Randomness (0-1).
            max_tokens: Maximum response tokens.
            stream: Whether to stream results.

        Returns:
            The generated text content, or None on failure.
        """
        if not self.available:
            return None

        target_model = model or DEFAULT_GROQ_MODEL
        
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        payload = {
            "model": target_model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": stream,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(
                    GROQ_BASE_URL,
                    json=payload,
                    headers=headers,
                    timeout=REQUEST_TIMEOUT_SECONDS
                )
                
                if response.status_code == 200:
                    data = response.json()
                    return data["choices"][0]["message"]["content"]
                else:
                    logger.error(
                        "Groq AI request failed (%d): %s", 
                        response.status_code, 
                        response.text
                    )
                    return None

        except Exception as exc:
            logger.error("Groq AI Client error: %s", exc)
            return None

    async def simplify_text(
        self, 
        text: str, 
        profile: str = "adhd"
    ) -> Optional[str]:
        """High-speed text simplification using Groq AI.

        Args:
            text: The text to simplify.
            profile: User profile (adhd, dyslexia, autism).

        Returns:
            Simplified text or None.
        """
        system_prompt = (
            "You are a plain-language editor trained in cognitive accessibility. "
            "Rewrite the provided text to be extremely clear and easy to understand. "
            "Use simple words, short sentences, and direct language. "
            "MANDATORY: Output ONLY the rewritten text. No preamble, no explanation."
        )
        
        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": f"Please simplify this text for a user with {profile}:\n\n{text}"}
        ]

        return await self.chat_completion(messages)
