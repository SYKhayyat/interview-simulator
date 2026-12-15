// Records the interviewer's short acknowledgements ("Mm-hmm, right.", "Hmm, okay.") and the
// nudge ("Let me stop you there. What's the bottom line?") once, into
// apps/web/public/fillers/, so the browser can play one the instant the
// candidate presses Done — or cuts into a long answer — instead of waiting for
// the voice provider.
//
//   npm run make-fillers                 # DEEPGRAM_API_KEY from the environment
//   npm run make-fillers -- ~/keys/deepgram
//
// The voice is TTS_VOICE (default athena), the same one the server speaks with,
// so a recorded acknowledgement sounds like the rest of the interview. Files are
// a few KB each and are committed: nothing is spent when they are played.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DeepgramTts } from '@isim/adapters';
import { FILLER_TEXT, NUDGE_TEXT } from '@isim/core';
import { CLIP_IDS, type ClipId } from '../../web/src/lib/fillers.ts';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '../../web/public/fillers');
const voice = process.env.TTS_VOICE?.trim() || 'athena';

/** The key from the environment, or from the file named on the command line. */
function apiKey(): string {
  const file = process.argv[2];
  const fromEnv = process.env.DEEPGRAM_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  if (!file) throw new Error('Set DEEPGRAM_API_KEY or name the file holding it: npm run make-fillers -- ~/keys/deepgram');
  const text = readFileSync(resolve(process.env.HOME ?? '', file.replace(/^~\/?/, '')), 'utf8').trim();
  // Some key files hold "NAME=value" or several lines; the key is the longest token.
  const candidates = text.split(/[\s=]+/).filter((w) => w.length > 20);
  const key = candidates.sort((a, b) => b.length - a.length)[0];
  if (!key) throw new Error(`${file} does not look like it holds a key`);
  return key.trim();
}

async function main(): Promise<void> {
  const tts = new DeepgramTts({ apiKey: apiKey(), voice });
  mkdirSync(outDir, { recursive: true });
  const textOf = (kind: ClipId) => (kind === 'nudge' ? NUDGE_TEXT : FILLER_TEXT[kind]);
  for (const kind of CLIP_IDS) {
    const text = textOf(kind);
    const audio = await tts.synthesize(text);
    const ext = audio.mime.includes('mpeg') ? 'mp3' : audio.mime.includes('wav') ? 'wav' : '';
    if (!ext) throw new Error(`${kind}: unexpected audio type ${audio.mime}`);
    const path = resolve(outDir, `${kind}.${ext}`);
    writeFileSync(path, audio.bytes);
    console.log(`${kind.padEnd(7)} "${text}"  ${(audio.bytes.length / 1024).toFixed(1)} KB  ${path}`);
  }
  console.log('\nListen to each one before committing: a voice can spell "Mm-hmm" out loud.');
  console.log('If one sounds wrong, change its wording in packages/core/src/fillers.ts and run this again.');
}

await main();
