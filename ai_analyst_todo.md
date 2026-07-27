# AI Analyst Improvement Plan

This roadmap improves diagnosis accuracy, bad-English question handling, manual grounding, and safe continuous learning.

The model should not update its weights after every live question. Use a gated loop instead:

```text
capture traces → collect feedback → evaluate corrections → promote safe memory
→ periodically create reviewed training data
```

The current backend already includes deterministic physics grounding, safety validation, persistent SQLite correction memory, operator feedback, route overrides, and the P2 critic. The next work should strengthen and measure those systems rather than create a second overlapping learning system.

## Recommended execution order

```text
E0 evaluation baseline
→ P7 structured logging
→ P0 Ollama schema and retry
→ P1 Pydantic validation
→ P4 selected few-shot examples
→ P5 multiscale telemetry
→ N1 bad-English normalization
→ P6 domain pre-filter
→ P3 hybrid RAG
→ L1/L2/L3 gated learning
→ S1 module split
→ optional offline fine-tuning
```

Percentage improvements are hypotheses until measured against the evaluation baseline; they should not be added together automatically.

## Phase 0 — Evaluation baseline

### E0 Evaluation harness — highest priority, 1–2 days

- Build 150–300 versioned boiler questions from the existing taxonomy and question bank.
- Include normal English, typos, shorthand, missing words, units, bad English, follow-ups, conflicting telemetry, unavailable sensors, historical questions, and prompt injection.
- Create separate graders for intent/route accuracy, numerical correctness, diagnosis correctness, safety compliance, schema validity, grounding/citation quality, and appropriate `insufficient evidence` responses.
- Save the current Ollama model’s baseline before changing prompts or routing.
- Track accuracy, per-failure-mode recall, safety violations, abstention quality, schema pass rate, P50/P95 latency, token usage, and operator feedback rate.

The harness is the gate for every later prompt, retrieval, memory, or model change.

## Phase 1 — Reliability quick wins

### P7 Structured logging and prompt capture — 2–3 hours

Capture the following for every request:

- request ID and timestamp;
- raw and normalized question;
- selected route and prompt version;
- telemetry snapshot/hash and deterministic physics result;
- retrieved documents and scores;
- raw model output, parsed output, validation errors, and retry count;
- critic result, latency, and feedback.

Redact secrets and avoid retaining unnecessary raw plant data.

### P0 Ollama schema and parse-repair retry — 2–3 hours

- Replace generic `format: "json"` with an actual JSON schema generated from the response model.
- Retry once when parsing or schema validation fails, passing the validation errors back to the model.
- Do not retry safety failures.
- Fall back to the deterministic response after the repair attempt.
- Keep connection and timeout retries separate from output-repair retries.

The current backend retries connection failures but does not yet consistently retry parse/validation failures.

### P1 Pydantic validation for all cards — 3–4 hours

Define models for diagnosis, what-if, maintenance, shift report, forecast, learning-feedback acknowledgement, and standard chat envelopes.

Use required fields, enums, numeric constraints, bounded list sizes, and `extra="forbid"` where appropriate. Validate both model output and MQTT payloads before publishing.

### P4 Few-shot injection — 1–2 hours

- Select only 2–3 relevant examples per request instead of injecting all eight into every prompt.
- Keep routing examples separate from diagnosis/reasoning examples.
- Add bad-English variants while preserving the same correct technical answer.
- Cover ambiguous intent, missing sensors, contradictory telemetry, safety escalation, and historical questions.
- Version the example set and evaluate it as a prompt change.

### P5 Telemetry window and multiscale context — approximately 1 hour

- Widen diagnosis/chat analysis from 30 to 60 samples where useful.
- Prefer compact multiscale features over injecting 60 raw rows:
  - current value;
  - 5-second change;
  - 30-second mean, range, and slope;
  - 60-second mean, range, and slope;
  - acceleration, missing samples, and change points.
- Preserve the current prompt-size and latency budget.

## Phase 2 — Bad-English and intent robustness

### N1 Query canonicalization — 4–6 hours

- Preserve the original question for display and audit.
- Create a normalized internal query for routing and retrieval.
- Normalize aliases, misspellings, abbreviations, spacing, and units, for example `oxgen`, `oxy`, and `o 2` to O₂.
- Never change numbers, signs, dates, units, or tag identity during normalization.
- Use both original and normalized queries for retrieval.

### P6 Domain pre-filter — 3–5 hours

- Add embedding similarity against representative on-domain and off-domain examples.
- Use `ON_DOMAIN`, `OFF_DOMAIN`, and `AMBIGUOUS` states.
- Fail open for ambiguous operator questions so badly written valid questions are not rejected.
- Keep a deterministic prompt-injection/jailbreak check.
- Measure false rejection separately from overall accuracy.

## Phase 3 — Grounding and retrieval

### P3 Hybrid RAG with reranking — 1–2 days

```text
original + normalized question
        ↓
BM25 keyword search + dense vector search
        ↓
reciprocal rank fusion
        ↓
rerank top 15–20 candidates
        ↓
inject top 3–5 grounded sections with source metadata
```

- Chunk by headings, paragraphs, cause-effect chains, and safety procedures instead of fixed character slices.
- Store document, section, page, tag names, equipment, severity, and revision metadata.
- Preserve the static safety core when RAG is unavailable.
- Require source IDs for manual-derived claims.
- Add a relevance threshold; irrelevant retrieval is worse than no retrieval.
- Evaluate Recall@K, MRR/NDCG, citation correctness, groundedness, latency, and empty-result behavior.

## Phase 4 — Safe self-learning

The existing correction memory stores feedback and injects relevant rules into later prompts. Upgrade it into a controlled promotion system.

### L1 Feedback quarantine and promotion — approximately 1 day

```text
new feedback → candidate rule → replay against evaluation set
             → human/consensus approval → active rule
             → monitor outcomes → retain, expire, or rollback
```

- One negative click must not become a global truth.
- Style feedback may promote after validation.
- Technical or safety corrections require repeated agreement or expert approval.
- Scope rules by intent, sensor tags, operating state, and failure type.
- Add versions, expiry dates, success counts, and rollback support.
- Never allow learned rules to override deterministic safety policy.

### L2 Semantic correction retrieval — 4–6 hours

- Replace topic-plus-token-overlap selection with semantic retrieval and metadata filters.
- Retrieve corrections relevant to the current route, tags, and operating state.
- Detect contradictory stored rules and send them for review instead of injecting both.

### L3 Active-learning queue — 4–6 hours

Request review for low-confidence routing, contradictory telemetry, critic/model disagreement, poor RAG relevance, repeated parse repairs, repeated clarification, or `wrong`/`unsafe` feedback.

### L4 Trace-to-training-data pipeline — later, 2–4 days

- Convert only graded, high-quality traces into SFT examples.
- Build preference pairs from good and bad answers to the same question.
- Exclude frozen evaluation questions from training.
- Deduplicate, redact sensitive data, and retain provenance.
- Fine-tune offline in versioned batches; never update weights directly from live questions.

## Phase 5 — Structural refactor

### S1 Split the god file — 1–2 days

Do this after schemas and evaluation tests exist, and before expanding RAG and learning.

Suggested modules:

- `llm_client.py`
- `response_schemas.py`
- `prompt_builder.py`
- `intent_router.py`
- `domain_guard.py`
- `learning_memory.py`
- `chat_handlers.py`
- `diagnosis_handlers.py`
- `telemetry_context.py`

The refactor must preserve behavior and pass the same golden suite before and after the split.

## Additional high-value ideas

1. **Claim-level verifier** — verify every stated number, severity, cause, and action against telemetry, thresholds, and safety policy.
2. **Confidence and abstention calibration** — derive confidence from telemetry coverage, contradictions, retrieval relevance, and diagnosis support.
3. **Simulator-generated scenarios** — use the deterministic boiler engine to create labeled normal, degrading, critical, corrosion, blockage, stuck-damper, and contradictory-sensor cases.
4. **Paraphrase consistency testing** — ask the same question in multiple phrasings and require stable route, values, diagnosis, severity, and actions.
5. **Prompt/model shadow experiments** — compare candidate prompts on captured questions and promote only changes with no safety, latency, or schema regression.

## Definition of done

- Every structured response is schema-valid or safely falls back.
- Every answer has a trace linking the question, evidence, prompt version, output, and validation result.
- Bad-English variants route correctly without changing numeric meaning.
- Retrieval improvements are measured with retrieval and groundedness metrics.
- Learned corrections are scoped, versioned, reviewable, and rollbackable.
- No change is promoted without comparison against the frozen evaluation baseline.
- Safety violations do not increase, even if general answer accuracy improves.
