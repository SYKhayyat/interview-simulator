// Provider failover (idea 25): try the primary model, then each fallback, moving on when a
// provider is overloaded (429/5xx). A timeout or a bad reply is not retried here: that is a
// deterministic failure, not a busy provider.
import { isTransient } from './decorators.ts';
import type { LlmStrategy } from './ports.ts';

export function withFallback(primary: LlmStrategy, fallbacks: LlmStrategy[]): LlmStrategy {
  if (fallbacks.length === 0) return primary;
  const chain = [primary, ...fallbacks];
  return {
    provider: primary.provider,
    model: primary.model,
    async complete(req) {
      let last: unknown;
      for (const strategy of chain) {
        try {
          return await strategy.complete(req);
        } catch (e) {
          last = e;
          if (!isTransient(e)) throw e;
        }
      }
      throw last;
    },
  };
}
