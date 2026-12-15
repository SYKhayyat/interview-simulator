import { describe, expect, it } from 'vitest';
import { claim, release, silence, speakingNow, type Sound } from '../src/voice-channel.ts';

/** A sound that records what happens to it, in order, so overlaps are visible. */
function sound(name: string, log: string[]): Sound & { stopped: number } {
  const s = {
    stopped: 0,
    stop: () => {
      s.stopped++;
      log.push(`stop:${name}`);
    },
  };
  return s;
}

describe('the interviewer voice channel', () => {
  it('stops the sound that was speaking before the new one starts', () => {
    const log: string[] = [];
    const question = sound('question', log);
    const acknowledgement = sound('ack', log);
    claim(question);
    log.push('play:question');
    // The question starts: everything before this line must already be silent.
    claim(acknowledgement);
    log.push('play:ack');
    expect(question.stopped).toBe(1);
    expect(acknowledgement.stopped).toBe(0);
    expect(log).toEqual(['play:question', 'stop:question', 'play:ack']);
    expect(speakingNow()).toBe(acknowledgement);
  });

  it('can never end up with two sounds claimed', () => {
    const log: string[] = [];
    const sounds = Array.from({ length: 20 }, (_, k) => sound(`${k}`, log));
    for (const s of sounds) claim(s);
    // Every one but the last was stopped, exactly once.
    expect(sounds.slice(0, -1).every((s) => s.stopped === 1)).toBe(true);
    expect(sounds.at(-1)!.stopped).toBe(0);
    expect(speakingNow()).toBe(sounds.at(-1));
  });

  it('silence() stops whatever holds it and leaves the channel empty', () => {
    const log: string[] = [];
    const question = sound('question', log);
    claim(question);
    silence();
    expect(question.stopped).toBe(1);
    expect(speakingNow()).toBeNull();
    silence(); // nothing to stop: safe
    expect(question.stopped).toBe(1);
  });

  it('a finished sound hands the voice back, and only its own', () => {
    const log: string[] = [];
    const first = sound('first', log);
    const second = sound('second', log);
    claim(first);
    claim(second);
    release(first); // late "onended" from the one that was cut
    expect(speakingNow()).toBe(second);
    release(second);
    expect(speakingNow()).toBeNull();
  });

  it('claiming the same sound twice does not stop it', () => {
    const log: string[] = [];
    const question = sound('question', log);
    claim(question);
    claim(question);
    expect(question.stopped).toBe(0);
  });
});
