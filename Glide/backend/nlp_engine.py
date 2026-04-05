"""
Glide — Cognitive Accessibility Engine
NLP Engine: Flesch-Kincaid readability analysis, passive voice detection,
jargon density measurement, domain-aware NER classification, and
sentence-level dependency-tree complexity graph scoring.

Sources:
    - Kincaid et al. (1975) — FK readability formula
    - Sweller (1988) — Cognitive Load Theory (intrinsic load)
    - W3C COGA Objective 3 — Clear Language
    - Research paper: "Cognitive Accessibility and HCI" (2020–2026)
"""

import re
import json
import logging
from collections import deque
from pathlib import Path
from typing import Optional

import spacy
from spacy.language import Language
from langdetect import detect, DetectorFactory
DetectorFactory.seed = 0 # Deterministic detection

try:
    from .models import NLPReport, SentenceComplexityScore
except ImportError:
    from models import NLPReport, SentenceComplexityScore

logger = logging.getLogger("glide.nlp")

# ---------------------------------------------------------------------------
# Named constants — Law #4: zero magic numbers
# ---------------------------------------------------------------------------

FK_WORD_COEFF: float = 0.39
"""Flesch-Kincaid coefficient for words-per-sentence ratio."""

FK_SYLLABLE_COEFF: float = 11.8
"""Flesch-Kincaid coefficient for syllables-per-word ratio."""

FK_INTERCEPT: float = -15.59
"""Flesch-Kincaid intercept constant."""

FK_MIN: float = 0.0
"""Minimum clamped FK grade level."""

FK_MAX: float = 20.0
"""Maximum clamped FK grade level."""

FK_SIMPLIFY_THRESHOLD: float = 8.0
"""FK grade above which simplification triggers to keep content within the 6th–8th grade target band."""

COMPLEXITY_FK_WEIGHT: float = 0.50
"""Text complexity sub-score weight for FK component."""

COMPLEXITY_JARGON_WEIGHT: float = 0.30
"""Text complexity sub-score weight for jargon density."""

COMPLEXITY_PASSIVE_WEIGHT: float = 0.20
"""Text complexity sub-score weight for passive voice percentage."""

FK_NORMALIZATION_CEILING: float = 16.0
"""FK grade value that maps to 1.0 in the complexity sub-score."""

MIN_WORD_COUNT: int = 5
"""Minimum word count for meaningful analysis."""

# Passive voice dependency labels from spaCy
PASSIVE_DEPS: frozenset[str] = frozenset({"auxpass", "nsubjpass"})
"""spaCy dependency labels indicating passive voice constructions."""

# Sentence complexity graph
MAX_SENTENCE_DEPTH: int = 12
"""Maximum tree depth that maps to complexity=1.0 in the sentence graph."""

TOP_SENTENCE_SCORES: int = 10
"""Number of highest-complexity sentences to include in the report."""

SENTENCE_SIMPLIFY_COMPLEXITY: float = 0.65
"""Sentence complexity threshold above which simplification is recommended."""

# Domain detection — NER entity type → domain label
NER_DOMAIN_MAP: dict[str, str] = {
    "DISEASE":      "medical",
    "SYMPTOM":      "medical",
    "MEDICATION":   "medical",
    "TREATMENT":    "medical",
    "LAW":          "legal",
    "STATUTE":      "legal",
    "REGULATION":   "legal",
    "ORG":          "general",   # too generic — resolved via jargon overlap
    "MONEY":        "finance",
    "PERCENT":      "finance",
    "CARDINAL":     "general",
    "GPE":          "general",
}
"""spaCy NER label → domain hint mapping. Refined by lexicon-overlap voting."""

# Minimum jargon-overlap fraction to declare a non-general domain
DOMAIN_JARGON_THRESHOLD: float = 0.005


class NLPEngine:
    """Core NLP analysis engine for Glide cognitive accessibility scoring.

    Performs Flesch-Kincaid readability analysis, passive voice detection,
    domain-aware jargon density measurement, sentence-level dependency-graph
    complexity scoring, and composite text complexity computation.

    Attributes:
        nlp: Loaded spaCy language model.
        jargon_set: General jargon lexicon (476 terms).
        common_words: 1500 most common English words.
        domain_lexicons: Per-domain sub-lexicons for NER-grounded detection.
    """

    def __init__(
        self,
        spacy_model: str = "en_core_web_sm",
        jargon_path: Optional[str] = None,
        freq_path: Optional[str] = None,
    ) -> None:
        """Initialize the NLP engine with spaCy model and word lists.

        Args:
            spacy_model: Name of the spaCy model to load.
            jargon_path: Path to jargon_lexicon.txt.
            freq_path: Path to freq_1500.txt.

        Raises:
            OSError: If the spaCy model is not installed.
        """
        try:
            self.nlp: Language = spacy.load(spacy_model)
            logger.info(f"Loaded spaCy model: {spacy_model}")
        except OSError as exc:
            logger.error(f"spaCy model '{spacy_model}' not found: {exc}")
            raise

        data_dir = Path(__file__).parent / "data"

        jargon_file = Path(jargon_path) if jargon_path else data_dir / "jargon_lexicon.txt"
        self.jargon_set: set[str] = self._load_word_list(jargon_file)
        logger.info(f"Loaded {len(self.jargon_set)} jargon terms")

        freq_file = Path(freq_path) if freq_path else data_dir / "freq_1500.txt"
        self.common_words: set[str] = self._load_word_list(freq_file)
        logger.info(f"Loaded {len(self.common_words)} common words")

        # Domain sub-lexicons: loaded once, looked up at runtime
        self.domain_lexicons: dict[str, set[str]] = {}
        for domain in ("medical", "legal", "tech", "finance"):
            lex_file = data_dir / f"jargon_{domain}.txt"
            self.domain_lexicons[domain] = self._load_word_list(lex_file)
            logger.info(f"Loaded {len(self.domain_lexicons[domain])} {domain} jargon terms")

    @staticmethod
    def _load_word_list(filepath: Path) -> set[str]:
        """Load a word list from a text file, ignoring comments and blanks.

        Args:
            filepath: Path to the word list file.

        Returns:
            Set of lowercase words from the file.
        """
        words: set[str] = set()
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                for line in f:
                    stripped = line.strip().lower()
                    if stripped and not stripped.startswith("#"):
                        words.add(stripped)
        except FileNotFoundError:
            logger.warning(f"Word list not found: {filepath}")
        return words

    # -----------------------------------------------------------------------
    # Domain detection — Feature 2
    # -----------------------------------------------------------------------

    def _detect_domain(self, doc: spacy.tokens.Doc, words: list[str]) -> str:
        """Detect the content domain using NER entity voting + jargon overlap.

        Strategy:
          1. Count NER entity types and map to domain hints.
          2. Compute jargon-overlap fraction with each domain sub-lexicon.
          3. Vote: lexicon overlap wins if above threshold; NER vote is tiebreaker.

        Args:
            doc: spaCy parsed document.
            words: Alpha-only tokens (lowercase) for lexicon lookup.

        Returns:
            Domain string: 'medical', 'legal', 'tech', 'finance', or 'general'.
        """
        word_set = {w.lower() for w in words}
        total_words = max(len(word_set), 1)

        # Lexicon-overlap voting
        lexicon_scores: dict[str, float] = {}
        for domain, lexicon in self.domain_lexicons.items():
            if lexicon:
                overlap = len(word_set & lexicon) / total_words
                lexicon_scores[domain] = overlap

        # Find domain with highest lexicon overlap
        best_domain = max(lexicon_scores, key=lambda d: lexicon_scores[d], default="general")
        best_score  = lexicon_scores.get(best_domain, 0.0)

        if best_score >= DOMAIN_JARGON_THRESHOLD:
            return best_domain

        # NER-based tiebreaker
        ner_votes: dict[str, int] = {}
        for ent in doc.ents:
            domain_hint = NER_DOMAIN_MAP.get(ent.label_, "general")
            if domain_hint != "general":
                ner_votes[domain_hint] = ner_votes.get(domain_hint, 0) + 1

        if ner_votes:
            return max(ner_votes, key=lambda d: ner_votes[d])

        return "general"

    def _detect_language(self, text: str) -> str:
        """Detect the dominant language of the text.

        Args:
            text: Input text.

        Returns:
            ISO 639-1 language code (default 'en').
        """
        try:
            return detect(text)
        except Exception:
            return "en"

    # -----------------------------------------------------------------------
    # Sentence complexity graph — Feature 3
    # -----------------------------------------------------------------------

    @staticmethod
    def _dependency_tree_depth(root: spacy.tokens.Token) -> int:
        """Compute maximum BFS depth of the spaCy dependency tree rooted at token.

        Args:
            root: Root token of the sentence (token.dep_ == 'ROOT').

        Returns:
            Maximum depth (root = depth 1).
        """
        if root is None:
            return 0

        max_depth = 0
        queue: deque[tuple[spacy.tokens.Token, int]] = deque([(root, 1)])

        while queue:
            node, depth = queue.popleft()
            max_depth = max(max_depth, depth)
            for child in node.children:
                queue.append((child, depth + 1))

        return max_depth

    def _score_sentences(
        self,
        doc: spacy.tokens.Doc,
    ) -> list[SentenceComplexityScore]:
        """Score each sentence by its dependency-tree BFS depth.

        Args:
            doc: spaCy parsed document.

        Returns:
            Top-N most complex sentences, sorted descending by complexity.
        """
        sentence_scores: list[SentenceComplexityScore] = []

        for sent in doc.sents:
            tokens = [t for t in sent if not t.is_space]
            if len(tokens) < 2:
                continue

            # Find the ROOT token in this sentence
            root_token = next((t for t in sent if t.dep_ == "ROOT"), None)
            if root_token is None:
                root_token = tokens[0]

            depth = self._dependency_tree_depth(root_token)
            complexity = round(min(depth / MAX_SENTENCE_DEPTH, 1.0), 3)

            sentence_scores.append(
                SentenceComplexityScore(
                    sentence=sent.text.strip()[:120],
                    complexity=complexity,
                    tree_depth=depth,
                    token_count=len(tokens),
                    needs_simplify=complexity >= SENTENCE_SIMPLIFY_COMPLEXITY,
                )
            )

        # Return the most complex sentences (highest cognitive demand first)
        sentence_scores.sort(key=lambda s: s.complexity, reverse=True)
        return sentence_scores[:TOP_SENTENCE_SCORES]

    # -----------------------------------------------------------------------
    # Core analysis
    # -----------------------------------------------------------------------

    def analyze(self, text: str) -> NLPReport:
        """Perform full NLP analysis on the given text.

        Computes Flesch-Kincaid grade, passive voice percentage,
        domain-aware jargon density, sentence complexity graph scores,
        and composite text complexity sub-score.

        Args:
            text: The text to analyze. Should be at least 50 characters.

        Returns:
            NLPReport with all computed metrics.
        """
        try:
            doc = self.nlp(text)

            words = [token.text for token in doc if token.is_alpha]
            total_words = max(len(words), 1)

            sentences = list(doc.sents)
            total_sentences = max(len(sentences), 1)

            total_syllables = sum(self._count_syllables(w) for w in words)

            # --- Flesch-Kincaid Grade Level ---
            # Source: Kincaid et al. (1975)
            fk_grade = (
                FK_WORD_COEFF * (total_words / total_sentences)
                + FK_SYLLABLE_COEFF * (total_syllables / max(total_words, 1))
                + FK_INTERCEPT
            )
            fk_grade = round(max(FK_MIN, min(fk_grade, FK_MAX)), 2)

            # --- Passive Voice Detection ---
            passive_count = sum(1 for token in doc if token.dep_ in PASSIVE_DEPS)
            passive_pct = round(min(passive_count / max(total_words, 1), 1.0), 3)

            # --- Domain Detection (Feature 2) ---
            domain = self._detect_domain(doc, words)

            # --- Domain-Aware Jargon Density ---
            # Use the detected domain's sub-lexicon for precise jargon matching,
            # fall back to the general lexicon if the domain has no sub-lexicon.
            domain_lexicon = self.domain_lexicons.get(domain, self.jargon_set)
            active_lexicon = domain_lexicon if domain_lexicon else self.jargon_set

            jargon_words_found: list[str] = []
            for word in words:
                w_lower = word.lower()
                if w_lower in active_lexicon and w_lower not in self.common_words:
                    jargon_words_found.append(w_lower)

            jargon_density = round(
                min(len(jargon_words_found) / max(total_words, 1), 1.0), 3
            )

            # --- Text Complexity Sub-Score ---
            text_complexity = round(
                COMPLEXITY_FK_WEIGHT * min(fk_grade / FK_NORMALIZATION_CEILING, 1.0)
                + COMPLEXITY_JARGON_WEIGHT * min(jargon_density, 1.0)
                + COMPLEXITY_PASSIVE_WEIGHT * min(passive_pct, 1.0),
                3,
            )

            # --- Simplification Trigger ---
            needs_simplify = fk_grade > FK_SIMPLIFY_THRESHOLD

            # --- Language Detection (Sarvam Routing) ---
            language = self._detect_language(text)

            # --- Sentence Complexity Graph (Feature 3) ---
            sentence_scores = self._score_sentences(doc)

            return NLPReport(
                fk_grade=fk_grade,
                text_complexity=text_complexity,
                passive_pct=passive_pct,
                jargon_density=jargon_density,
                jargon_words=list(set(jargon_words_found)),
                word_count=total_words,
                sentence_count=total_sentences,
                syllable_count=total_syllables,
                needs_simplify=needs_simplify,
                domain=domain,
                language=language,
                sentence_scores=sentence_scores,
            )

        except Exception as exc:
            logger.error(f"NLP analysis failed: {exc}")
            return NLPReport(
                fk_grade=0.0,
                text_complexity=0.0,
                passive_pct=0.0,
                jargon_density=0.0,
                jargon_words=[],
                word_count=0,
                sentence_count=1,
                syllable_count=0,
                needs_simplify=False,
                domain="general",
                sentence_scores=[],
            )

    @staticmethod
    def _count_syllables(word: str) -> int:
        """Count syllables in a word using vowel-group heuristic.

        Args:
            word: A single English word.

        Returns:
            Estimated syllable count (minimum 1).
        """
        original_word = re.sub(r"[^a-z]", "", word.lower().strip())
        if not original_word:
            return 1

        # Remove trailing 'e' for counting, but keep the original word so
        # terminal "le" handling still works for words like "table" and "simple".
        count_word = original_word
        if original_word.endswith("e") and len(original_word) > 2:
            count_word = original_word[:-1]

        # Count vowel groups
        vowel_groups = re.findall(r"[aeiouy]+", count_word)
        count = len(vowel_groups)

        # Handle special suffixes — checked against original_word (not count_word)
        if (
            original_word.endswith("le")
            and len(original_word) > 2
            and original_word[-3] not in "aeiouy"
        ):
            count += 1
        if (
            original_word.endswith("ed")
            and len(original_word) > 3
            and original_word[-3] not in "dt"
        ):
            count -= 1

        return max(count, 1)
