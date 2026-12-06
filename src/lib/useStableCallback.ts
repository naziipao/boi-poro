import { useCallback, useRef } from "react";

/**
 * Returns a function whose identity never changes but which always calls the
 * latest `fn`. Lets memoized children receive handlers that close over fresh
 * state without being re-rendered on every parent render.
 */
export function useStableCallback<A extends unknown[], R>(
  fn: (...args: A) => R
): (...args: A) => R {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...args: A) => ref.current(...args), []);
}
