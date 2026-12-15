// The story bank (§4.7): a candidate's own examples, kept apart from any one
// interview so they can be told again. Pure rules only: no I/O.
import { DomainError } from './errors.ts';
import type { Story } from './types.ts';

export const MAX_STORY_TITLE = 120;
export const MAX_STORY_TEXT = 6000;
/** More themes than this and a story is filed everywhere, which is the same as nowhere. */
export const MAX_STORY_THEMES = 5;
export const MAX_THEME_CHARS = 40;
/** Shorter than this is a note to self, not something to tell in an interview. */
export const MIN_STORY_CHARS = 20;

/** Themes, trimmed and distinct. Unknown names are kept: the user may file their own. */
export function cleanThemes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const theme = item.replace(/\s+/g, ' ').trim();
    if (!theme) continue;
    const key = theme.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(theme.length > MAX_THEME_CHARS ? theme.slice(0, MAX_THEME_CHARS).trimEnd() : theme);
    if (out.length >= MAX_STORY_THEMES) break;
  }
  return out;
}

/** A title from the story's own first words, so one saved in a hurry is still findable. */
export function firstWords(text: string, fallback = 'Untitled story'): string {
  const t = text.replace(/\s+/g, ' ').trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(t);
  const first = (sentence ? sentence[0] : t).replace(/[.!?]+$/, '').trim();
  if (!first) return fallback;
  return first.length > MAX_STORY_TITLE ? `${first.slice(0, MAX_STORY_TITLE).trimEnd()}…` : first;
}

/** What the user typed when adding, editing or saving a story. */
export interface StoryInput {
  title?: unknown;
  text?: unknown;
  themes?: unknown;
}

export interface CleanStory {
  title: string;
  text: string;
  themes: string[];
}

/**
 * Checks a story before it is stored, and says plainly what is missing. The
 * title may be left out: it is taken from the story's first words.
 */
export function storyInput(input: StoryInput, fallbackTitle = 'Untitled story'): CleanStory {
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, MAX_STORY_TEXT) : '';
  if (text.length < MIN_STORY_CHARS) {
    throw new DomainError('invalid', 'Write the story first: what happened, what you did, and how it turned out.');
  }
  const typedTitle = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim() : '';
  const title = (typedTitle.slice(0, MAX_STORY_TITLE) || firstWords(text, fallbackTitle)) || fallbackTitle;
  return { title, text, themes: cleanThemes(input.themes) };
}

/**
 * Themes from the known list that no story covers yet, in the list's own order.
 * A suggestion, so the caller must word it as one: having no story yet is not
 * a fault, and a theme the user tagged with their own name is still covered.
 */
export function themeGaps(known: readonly string[], stories: Pick<Story, 'themes'>[]): string[] {
  const have = new Set(stories.flatMap((s) => s.themes.map((t) => t.toLowerCase())));
  return known.filter((t) => !have.has(t.toLowerCase()));
}
