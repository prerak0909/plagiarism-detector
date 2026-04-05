"""
Glide — OpenAI Client Tests

Focused tests for prompt construction, privacy redaction, and response parsing.
"""

import os
import sys


sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from openai_client import OpenAIClient  # noqa: E402


def test_build_system_prompt_includes_profile_guidance() -> None:
    """Each profile should add distinct instructions to the shared prompt."""
    adhd_prompt = OpenAIClient._build_system_prompt("adhd")
    dyslexia_prompt = OpenAIClient._build_system_prompt("dyslexia")
    autism_prompt = OpenAIClient._build_system_prompt("autism")

    assert "ADHD readers" in adhd_prompt
    assert "dyslexia support" in dyslexia_prompt
    assert "autistic readers" in autism_prompt
    assert "GLIDE_EMAIL_1" in adhd_prompt


def test_redaction_round_trip_restores_sensitive_values() -> None:
    """Masked sensitive tokens should restore back to the original text exactly."""
    text = (
        "Email me at tester@example.com, call +91 98765 43210, "
        "or visit https://example.com/reset/123456."
    )

    redacted_text, replacements, redaction_count = OpenAIClient._redact_sensitive_text(text)
    restored_text = OpenAIClient._restore_sensitive_text(redacted_text, replacements)

    assert redaction_count == 3
    assert "tester@example.com" not in redacted_text
    assert "+91 98765 43210" not in redacted_text
    assert "https://example.com/reset/123456" not in redacted_text
    assert restored_text == text


def test_extract_openai_text_from_string_content() -> None:
    """Chat completion string content should extract cleanly."""
    payload = {
        "choices": [
            {
                "message": {
                    "content": "Plain simplified text",
                }
            }
        ]
    }

    assert OpenAIClient._extract_openai_text(payload) == "Plain simplified text"


def test_extract_openai_text_from_list_content() -> None:
    """List-form content parts should be joined into a plain string."""
    payload = {
        "choices": [
            {
                "message": {
                    "content": [
                        {"type": "text", "text": "First line"},
                        {"type": "text", "text": "Second line"},
                    ]
                }
            }
        ]
    }

    assert OpenAIClient._extract_openai_text(payload) == "First line\nSecond line"
