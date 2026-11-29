# PlagiShield analysis quality and consented model tuning

## What the current AI does

PlagiShield is a multi-stage analysis application, not a single LLM prompt. The current pipeline combines:
- document text extraction and normalization;
- discovery of candidate works from public scholarly catalogs;
- deterministic contiguous-passage matching against retrieved source text;
- grammar and language checks;
- bibliography title lookup and reference warnings;
- experimental writing-pattern signals;
- optional Gemini language review and evidence-led report synthesis.

Similarity is a measure of overlap with the sources actually retrieved. It is not a plagiarism verdict and it does not represent complete coverage of institutional repositories. The writing-pattern signal is experimental and is not a validated authorship detector. Human review remains essential.

## Gemini configuration

Set `GEMINI_API_KEY` as a server-only deployment secret. Never use a `VITE_` prefix for it and never store it in browser storage. The application has an authenticated configuration check that returns only whether the key exists and the active model name.

## Human feedback

A report reviewer can rate one module for one analysis:
- accurate;
- false positive;
- missed issue;
- uncertain.

Feedback is associated with the user's account and analysis. The separate `allow_training` checkbox is off by default. Leaving it unchecked stores feedback for quality review only. It does not grant permission to export that record into a future tuning dataset.

Only records with `allow_training = true` and `review_status = 'approved'` can be exported. The review status defaults to `pending`. An authorized administrator must review the consent, rights to use the submission, privacy, and label quality before changing it to `approved`. Uncertain outcomes are never exported.

The feedback table is created by migration:

`supabase/migrations/20261129131000_create_analysis_feedback.sql`

Apply database migrations in a controlled Supabase release after reviewing the migration history and backup policy. The repository change does not apply the migration to the live project.

## Exporting a candidate evaluation/tuning dataset

This operation is manual and administrator-only. It does not start a training job or deploy a model.

Set these environment variables in a secure local/admin environment:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `AI_TRAINING_EXPORT_REVIEWED=true`

Then run:

```bash
npm run export:feedback
```

Optional: set `AI_TRAINING_EXPORT_DIR` to choose an output directory. By default, output is written under `training-exports/`, which is excluded from Git.

The script:
1. selects only explicit-consent records approved by an administrator;
2. excludes uncertain outcomes;
3. retrieves the saved analysis evidence associated with the feedback;
4. removes common direct identifiers such as email addresses, phone numbers, URLs, and UUIDs;
5. creates separate deterministic 80/20 training and validation JSONL files and a manifest.

Redaction is best-effort, not a guarantee of anonymization. A human administrator must inspect the output before uploading it anywhere. Never export confidential submissions, third-party personal data, or documents without the necessary rights and permissions.

The script requires at least 100 training examples and 20 validation examples before it marks the candidate dataset ready. The actual Google tuning workflow should use a separately reviewed holdout dataset and an agreed model-quality evaluation. The initial dataset is a *quality-label classifier* (accuracy / false-positive / missed-issue), not a replacement for the similarity engine and not a Turnitin/Drillbit-equivalent corpus.

## Controlled model release

Do not automatically train on each new feedback event. A safe release requires:
1. enough diverse, approved, consented labels;
2. human adjudication of labels and privacy review;
3. train, validation, and untouched test splits;
4. baseline comparison against the existing pipeline;
5. per-module false-positive and false-negative review;
6. a candidate model behind a feature flag;
7. a rollback path and ongoing quality monitoring.

Gemini supervised tuning is carried out through Google Cloud's supported tuning workflow. The regular Gemini API key used for request-time generation does not itself create a continuously self-learning model. A tuning job, validation, model evaluation, and explicit model-version rollout are separate steps.

## Current deployment prerequisites

The code branch cannot change the live Supabase authentication configuration or Vercel project settings. Before relying on the new feature in production:
- apply the new feedback migration to the correct Supabase project;
- confirm the Supabase Auth Site URL and redirect allow-list include the canonical PlagiShield callback;
- enable Google OAuth with valid provider credentials if Google sign-in is required;
- set the Gemini key in the correct server-side production environment;
- rotate any credentials that were ever committed to Git history.

No production data is exported by default, no model is tuned by this script, and no production deployment is initiated by this repository change.
