import type { ScopedThreadRef } from "@t3tools/contracts/environment";

type Advance = (source: ScopedThreadRef) => void;
let registered: Advance | null = null;

export function registerAdvanceToNextThread(advance: Advance): () => void {
  registered = advance;
  return () => {
    if (registered === advance) registered = null;
  };
}

export function advanceToNextThread(source: ScopedThreadRef): void {
  registered?.(source);
}
