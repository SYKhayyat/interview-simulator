# 1. Privacy you can state (§4.4)

**Goal:** providers are told not to train on user data, and the app says so truthfully.

**Build**
- `packages/adapters/src/speech/stt.ts` and `tts.ts`: send `mip_opt_out=true` on
  every Deepgram request.
- `packages/adapters/src/llm/providers.ts`: where the payload adds `usage` for
  OpenRouter, also add `provider: { data_collection: 'deny' }`. Other providers must
  not get the field.
- `apps/web/public/privacy.html`: rewrite from what the code does. Known errors: it
  names Google Gemini (it is OpenRouter with the configured models, plus Deepgram for
  both transcription and the voice); it says deletion is only by asking the operator
  (users can delete permanently themselves); it describes the daily limit as
  interviews (it is questions); it omits the 90-day purge of AI logs and events.
- `notice.tsx`: one sentence, "Your recordings are never used to train AI models."

**Traps**
- The transcriber retries without key terms after a 400. Both requests need the opt-out.
- `deny` can leave a model with no provider at all. Before merging, a person must make
  one real call each with the interviewer, analyzer and judge models.
- Check whether Deepgram charges a different price with the opt-out. If so, update
  the cost constants.
- The notice sentence ships only once both checks pass. Otherwise leave it out and say so.

**Done when:** tests assert the opt-out on first try, retry and TTS, and `deny` on both
streamed and normal OpenRouter calls; the privacy page matches the code.
