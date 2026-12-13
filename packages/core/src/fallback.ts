// Provider failover (idea 25): try the primary model, then each fallback, moving on when a
// provider is overloaded (429/5xx). A timeout or a bad reply is not retried here: that is a
// deterministic failure, not a busy provider.
import { isTransient } from './decorators.ts';
import type { LlmResponse, LlmStrategy } from './ports.ts';

export function withFallback(primary: LlmStrategy, fallbacks: LlmStrategy[]): LlmStrategy {
  if (fallbacks.length === 0) return primary;
  const chain = [primary, ...fallbacks];
  // Try each strategy in turn, moving on only when a provider is overloaded.
  const tryChain = async (call: (s: LlmStrategy) => Promise<LlmResponse>, started = () => false): Promise<LlmResponse> => {
    let last: unknown;
    for (const strategy of chain) {
      try {
        return await call(strategy);
      } catch (e) {
        last = e;
        if (!isTransient(e) || started()) throw e;
      }
    }
    throw last;
  };
  return {
    provider: primary.provider,
    model: primary.model,
    complete: (req) => tryChain((s) => s.complete(req)),
    // Streams when a provider can, otherwise answers whole. A provider that fails
    // after it began streaming is not retried: its tokens already reached the user.
    completeStream: (req, onDelta) => {
      let sent = false;
      const relay = (t: string) => { sent = true; onDelta(t); };
      return tryChain((s) => (s.completeStream ? s.completeStream(req, relay) : s.complete(req)), () => sent);
    },
  };
}
