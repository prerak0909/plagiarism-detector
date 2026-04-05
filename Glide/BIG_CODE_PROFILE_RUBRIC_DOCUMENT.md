# Glide: Profile Behavior, Rubric Coverage, AI and Algorithm Mapping

This document explains:

1. What each Glide profile does.
2. What exact changes each profile makes on a website.
3. Why those changes help ADHD, Dyslexia, and Autism accessibility.
4. Where the project uses AI and where it uses deterministic algorithms.
5. How well the current solution maps to the Big Code 2026 evaluation rubric.

---

## 1. Glide in One Paragraph

Glide is a Chrome extension for the "Neuro-Inclusive Web Interface" problem statement. It turns any website into a cognitively accessible reading experience by first measuring the page's Cognitive Load Score (CLS), then reducing that load through a layered pipeline: DOM analysis, NLP analysis, distraction removal, image/media cleanup, profile-specific CSS injection, optional text simplification, and dynamic blocking of newly injected distractions. The system combines AI where language understanding is needed and deterministic algorithms where reliability, speed, and explainability matter more.

---

## 2. What Happens on Every Website Before a Profile Is Applied

Glide does not blindly recolor a page. It first analyzes the page and then transforms it.

### 2.1 Analysis Stage

- `content/domAnalyzer.js` performs a breadth-first traversal of the DOM tree.
- It computes:
  - visual entropy
  - WCAG-related readability violations
  - distraction density
  - visible page text
- `backend/nlp_engine.py` analyzes the extracted text for:
  - Flesch-Kincaid reading grade
  - passive voice percentage
  - jargon density
  - text complexity
- `content/clsCalculator.js` combines these values into the Cognitive Load Score:

```text
CLS = 0.30 × Text Complexity
    + 0.25 × Visual Entropy
    + 0.25 × WCAG Score
    + 0.20 × Distraction Density
```

### 2.2 Transformation Stage

When the user selects a profile, Glide runs these modules:

- Layout Agent: removes clutter, pauses GIFs, mutes videos.
- Image Agent: decides whether to keep, remove, or desaturate images.
- Visual Agent: injects the selected profile CSS and font.
- Text Agent: simplifies complex text only when the FK grade is above threshold.
- Guardian Agent: blocks distractions that appear later through dynamic page updates.

This means all three profiles share a common cleanup pipeline, but each profile has its own visual and sensory strategy.

---

## 3. Common Changes Applied Across All Profiles

These changes are not unique to one profile. They are part of Glide's baseline accessibility pipeline.

### 3.1 Distraction Removal

The Layout Agent removes or hides:

- ads
- cookie banners
- chat widgets
- sidebars
- related-content panels
- newsletter prompts
- carousels and sliders

Why this matters:

- For ADHD, it reduces attention hijacking.
- For Dyslexia, it reduces visual crowding.
- For Autism, it reduces sensory overload and unpredictability.

### 3.2 Media Stabilization

Glide also:

- pauses GIFs where possible
- mutes autoplay videos
- hides distracting video iframes

Why this matters:

- motion is a major source of cognitive overload
- autoplay media competes with reading attention
- unpredictable movement is especially difficult for autistic users

### 3.3 Safe Content Preservation

Glide does not remove everything aggressively. It explicitly preserves:

- images inside `<figure>` with `<figcaption>`
- header or navigation logos
- semantic content that provides orientation or meaning

Why this matters:

- the tool is not supposed to break the site
- autistic users often depend on identity anchors such as logos
- informational images still matter for comprehension

### 3.4 Dynamic Protection

After transformation, the Guardian Agent uses `MutationObserver` to catch new distractions injected later.

Why this matters:

- many sites reinsert ads or widgets after page load
- without Guardian, the interface could become cluttered again seconds later

---

## 4. Profile-by-Profile Explanation

## 4.1 ADHD Profile

### Main Goal

The ADHD profile is designed to reduce attention fragmentation and help the user stay on the reading task.

### File

- `profiles/adhd.css`

### Exact Changes

- Uses the **Lexend** font.
- Sets body text to **17px**.
- Increases line height to **1.8**.
- Increases letter spacing to **0.12em**.
- Increases word spacing to **0.16em**.
- Forces **left-aligned** text.
- Limits paragraphs and lists to **65ch** width.
- Adds **2em** paragraph spacing.
- Applies a calm **Limelight** background (`#EDECE9`) with dark text (`#121212`).
- Uses **Sky Blue** and **Matcha Green** accents for links, selection, focus, and hover.
- Removes all animation, transitions, and smooth scrolling.
- Keeps forms, tables, blockquotes, code blocks, and focus states readable and visually consistent.

### What Else Happens When ADHD Is Applied

- distractions are removed by the Layout Agent
- large decorative images may be removed by the Image Agent
- GIFs and autoplay videos are neutralized
- complex text may be simplified if the NLP score says it is too hard

### Why These Changes Help ADHD Users

- Lexend is associated with improved reading fluency.
- Larger spacing reduces visual crowding and makes scanning easier.
- A 65-character line width prevents "wall of text" fatigue.
- Removing animations and transitions reduces involuntary attentional capture.
- Strong focus outlines and link underlines reduce ambiguity.
- Calm accents help guide the eye without overstimulation.

### Best Way to Describe ADHD Profile in Submission

The ADHD profile is an attention-management profile. It reduces interruptions, widens spacing, constrains line length, removes motion, and converts the page into a calmer scanning environment.

---

## 4.2 Dyslexia Profile

### Main Goal

The Dyslexia profile is designed to improve letter discrimination, line tracking, spacing clarity, and readability of dense text.

### File

- `profiles/dyslexia.css`

### Exact Changes

- Uses the **OpenDyslexic** font.
- Sets body text to **18px**.
- Sets line height to **2.0**.
- Uses **0.12em** letter spacing.
- Uses **0.16em** word spacing.
- Forces **left alignment**.
- Keeps line width near **65ch**.
- Sets paragraph spacing to **2em**.
- Removes italics from `em`, `i`, `cite`, `var`, `dfn`, and `address`.
- Uses a **Cloud White** background (`#FEFCF6`) to reduce halation.
- Uses **Matcha Green** accents for focus, links, and overlays.
- Adds subtle hover overlays on paragraphs and list items.
- Uses thicker underlines and larger underline offset for link clarity.
- Keeps tables, code blocks, and form controls more spacious than the ADHD version.

### What Else Happens When Dyslexia Is Applied

- the same clutter-removal pipeline still runs
- difficult text may be simplified when the backend detects high complexity
- jargon words can be explained with tooltips
- focus mode and TTS can support reading further

### Why These Changes Help Dyslexic Users

- OpenDyslexic emphasizes letterform differences and reduces letter confusion.
- Larger line height helps tracking from one line to the next.
- Larger text and extra spacing reduce crowding effects.
- Removing italics avoids slanted letterforms that are harder to decode.
- Thick and offset underlines make links easier to identify.
- Soft color overlays can function like a lightweight reading ruler effect.

### Best Way to Describe Dyslexia Profile in Submission

The Dyslexia profile is a decoding-support profile. It focuses on font legibility, line tracking, letter spacing, word spacing, removal of italics, and strong visual separation between reading units.

---

## 4.3 Autism Profile

### Main Goal

The Autism profile is designed to reduce sensory intensity, visual noise, and unpredictability.

### File

- `profiles/autism.css`

### Exact Changes

- Uses **Atkinson Hyperlegible**.
- Sets body text to **16px**.
- Uses **1.7** line height.
- Uses **0.10em** letter spacing.
- Uses **0.14em** word spacing.
- Forces **left alignment**.
- Limits text blocks to **65ch**.
- Sets background to **Macaroon** (`#EDE9DC`) with **Onyx** text (`#121212`).
- Uses **Warm Brown** (`#8D6E63`) as the primary accent.
- Removes all animations, transitions, and smooth scrolling.
- Applies `saturate(0.4)` to images.
- Removes background images from non-image elements.
- Suppresses box shadows.
- Keeps the visual palette tightly constrained to reduce overstimulation.
- Keeps forms, tables, and separators simple and low-noise.

### Additional Autism-Specific Image Behavior

The Image Agent has a specific rule for Autism:

- if an image is kept and is not semantically critical, it is still desaturated rather than fully removed

This is important because Autism support in Glide is not only about typography. It is also about lowering sensory intensity.

### Why These Changes Help Autistic Users

- low-saturation visuals reduce sensory stress
- removing transitions makes the page more predictable
- fewer colors reduce visual complexity
- removing decorative background images cuts visual noise
- Atkinson Hyperlegible improves character distinction
- warm, low-contrast accents feel calmer than bright attention-grabbing colors

### Best Way to Describe Autism Profile in Submission

The Autism profile is a sensory-reduction profile. It minimizes motion, color complexity, decorative imagery, background effects, and abrupt visual change while preserving structure and orientation.

---

## 5. Quick Comparison Table

| Profile | Primary Need | Main Font | Visual Strategy | Key Difference |
|---|---|---|---|---|
| ADHD | reduce distraction and improve scanning | Lexend | calm layout + spacing + no motion | best for attention management |
| Dyslexia | improve decoding and line tracking | OpenDyslexic | larger spacing + no italics + clearer link/paragraph cues | best for reading mechanics |
| Autism | reduce sensory overload and unpredictability | Atkinson Hyperlegible | desaturated, low-noise, low-motion, constrained palette | best for sensory stability |

---

## 6. Where AI Is Actually Used

This is an important judging point: not every component named "agent" is AI.

### 6.1 AI / ML Components

#### A. spaCy NLP Model

File:

- `backend/nlp_engine.py`

Used for:

- tokenization
- sentence segmentation
- dependency parsing
- passive voice detection

Why it qualifies as AI/ML:

- it uses a pretrained NLP model rather than simple regex-only logic
- it provides linguistic structure needed for passive voice analysis

#### B. Gemini 2.5 Flash

File:

- `backend/gemini_client.py`

Used for:

- plain-language rewriting of complex text
- jargon reduction
- sentence simplification
- active-voice rewriting

Why it qualifies as AI:

- it is a large language model generating simplified text under explicit constraints

Important honesty note:

- the current backend uses the same simplification logic for all profiles
- the `profile` parameter is passed through the extension, but the Gemini prompt is currently generic rather than ADHD-specific, Dyslexia-specific, or Autism-specific

### 6.2 AI Trigger Logic

Gemini is not used on every page. It is triggered only when:

- Reading level above the Grade 8 target band

Why this is good:

- lowers cost
- lowers latency
- keeps architecture scalable
- avoids unnecessary rewriting of already simple text

---

## 7. Where Deterministic Algorithms Are Used

Much of Glide's strength comes from explainable algorithms rather than black-box AI.

### 7.1 DOM Analysis Algorithm

File:

- `content/domAnalyzer.js`

Algorithms used:

- breadth-first search over the DOM tree
- set-based counting of unique colors and font families
- weighted scoring for visual entropy and WCAG score
- distraction density measurement using selector matching

Data structures used:

- queue for BFS traversal
- `Set` for color diversity and font diversity
- arrays for text extraction and distraction collection
- object maps for weight lookup

### 7.2 CLS Scoring Algorithm

File:

- `content/clsCalculator.js`

Algorithm used:

- weighted composite scoring function
- normalization and clamping to `[0, 1]`
- percentage-improvement computation before vs after transformation

Why it matters:

- gives the project a measurable cognitive accessibility metric
- makes the system evaluable, not just visual

### 7.3 Layout Rule Engine

File:

- `content/layoutAgent.js`

Algorithm used:

- selector-based rule engine for hiding distractions
- GIF freezing through canvas snapshotting
- autoplay video suppression
- logo-preservation logic

### 7.4 Image Decision Tree

File:

- `content/imageAgent.js`

Algorithm used:

- 7-rule priority decision tree

The image agent decides whether to:

- keep an image
- remove an image
- desaturate an image

This is a strong rubric point because it is explicit, explainable, and testable.

### 7.5 Tooltip Pipeline

File:

- `content/tooltipAgent.js`

Algorithm used:

- TreeWalker over visible text nodes
- keyword matching against jargon words
- in-place DOM wrapping with plain-English definitions

### 7.6 Guardian Algorithm

File:

- `content/guardianAgent.js`

Algorithm used:

- `MutationObserver` for real-time monitoring
- selector matching against newly injected nodes
- attribute-change checking for reactivated clutter

### 7.7 Readability Formula

File:

- `backend/nlp_engine.py`

Algorithms used:

- Flesch-Kincaid grade calculation
- syllable-count heuristic
- jargon density scoring
- passive voice percentage
- text complexity calculation

---

## 8. Rubric Coverage Audit

Below is the most honest assessment against the Big Code 2026 rubric.

### 8.1 Potential Impact & Uniqueness of Proposed Idea (20%)

### Status: Strongly Covered

Why:

- The problem is real and socially important.
- The project targets a clearly underserved group: ADHD, Dyslexia, and Autism users.
- The solution introduces a new metric, **Cognitive Load Score**, instead of only offering cosmetic profile changes.
- It works on arbitrary third-party websites, which increases impact.
- The profile system is grounded in research rather than generic themes.

What to emphasize in submission:

- "We do not just recolor pages. We measure and reduce cognitive load in real time."
- "The novelty is the combination of scoring, profile adaptation, and selective AI simplification."

### 8.2 Usage of Correct DS/Algorithm, AI Technique, Architectural Scalability & Functionality (50%)

### Status: Strongly Covered

Why:

- Uses BFS on the DOM.
- Uses sets, weight maps, queues, dictionaries, and rule engines.
- Uses a formal multi-factor accessibility score.
- Uses spaCy for NLP and Gemini for selective simplification.
- Uses a modular extension + backend architecture.
- Keeps the backend optional for resilience.
- Uses selective LLM invocation for scalability.
- Uses dynamic blocking for real-world website behavior.

What is especially strong:

- explainable algorithms
- local-first architecture
- graceful fallback behavior
- profile-specific visual logic

What could still be stronger:

- add caching of NLP results per page/domain
- add real scalability numbers across many tabs/pages
- make Gemini prompting truly profile-aware instead of generic

### 8.3 Code Quality (10%)

### Status: Strongly Covered

Why:

- codebase is modular and separated by responsibility
- CSS profiles are separate files
- JS functions have JSDoc
- Python functions have docstrings
- named constants reduce magic numbers
- safe fallbacks exist across the stack
- tests exist for both JS and Python logic

What to highlight:

- modular agent-based architecture
- separation of frontend extension and backend NLP
- explicit engineering constraints and guardrails

### 8.4 Model Evaluation & Testing (20%)

### Status: Covered, But This Is the Weakest of the Four Rubric Areas

What is already covered well:

- JavaScript tests for CLS, DOM analyzer, and agents
- Python unit tests for NLP engine
- benchmark runner for 10 pages x 3 profiles = 30 benchmark rows
- before/after CLS benchmarking
- latency targets
- limitations and error analysis documented in README

What is not yet fully covered for a top score:

- no real user study with ADHD, Dyslexia, or Autism participants
- benchmark pages are simulated rather than drawn from a public dataset
- no end-to-end automated browser test on live sites
- no human evaluation rubric for Gemini simplification fidelity

Best honest wording:

"Evaluation is strong for a prototype, but can be improved further with live-user studies, real-site corpus benchmarking, and explicit fidelity scoring for AI simplification."

---

## 9. So, Is Everything Covered According to the Rubric?

### Short Answer

Mostly yes. The project covers all four rubric categories, and it covers them in a meaningful technical way.

### Honest Answer

The project is strongest in:

- impact and uniqueness
- algorithms and architecture
- code quality

The project is good but not perfect in:

- model evaluation and testing

### Final Verdict

If presented well, Glide already has enough substance to score well in the rubric because it is:

- technically real
- algorithmically explainable
- grounded in research
- measurable
- tested

To maximize the final score, the biggest improvements would be:

1. Add a small real-world test set of websites and record actual before/after screenshots.
2. Add a short human evaluation of Gemini outputs for factual preservation.
3. Add a few sentences on scalability and latency under larger browsing workloads.
4. Mention clearly that non-LLM agents are deterministic by design for trust and speed.

---

## 10. Best Submission Positioning

If you want the judges to understand the system quickly, position it like this:

"Glide is not a theme switcher. It is a cognitive accessibility engine. It measures the complexity of a webpage using a weighted Cognitive Load Score, then reduces that score through explainable algorithms, selective AI simplification, and three research-backed neuro-inclusive profiles for ADHD, Dyslexia, and Autism."

---

## 11. One-Line Summary for Each Profile

- **ADHD:** Reduces distraction and improves scanability through calmer layout, wider spacing, motion removal, and attention-safe styling.
- **Dyslexia:** Improves decoding and reading flow through dyslexia-friendly typography, larger spacing, no italics, and stronger paragraph/link separation.
- **Autism:** Reduces sensory intensity through desaturation, motion removal, low-noise visuals, limited color palette, and predictable structure.

---

## 12. Suggested Improvements Before Final Submission

- Add a `docs/` screenshot folder showing before/after pages for each profile.
- Add one small table showing real measured CLS changes on 3 to 5 actual websites.
- Add one paragraph explaining that profile-specific AI prompting is a future extension and current profile differentiation is handled through deterministic visual logic.
- Add one short architecture diagram in the final PDF.
- Add one line showing the exact test counts and benchmark counts.

---

## 13. Final Takeaway

Glide is a strong rubric-aligned prototype because it does three things well at the same time:

- it defines a measurable accessibility metric
- it uses explainable transformation algorithms
- it applies AI only where AI adds real value

That combination makes the project much stronger than a simple browser theme or a pure LLM wrapper.
