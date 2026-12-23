import { useCallback, useEffect, useState } from 'react';

interface AsyncData<T> {
  data: T | null;
  error: unknown;
  retry: () => void;
}

/**
 * Runs `load` when the screen opens, whenever `load` changes, and on `retry`.
 * Wrap `load` in useCallback. An answer that arrives too late is dropped.
 */
export function useAsyncData<T>(load: () => Promise<T>): AsyncData<T> {
  const [state, setState] = useState<{ data: T | null; error: unknown }>({ data: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setState({ data: null, error: null });
    load().then(
      (data) => current && setState({ data, error: null }),
      (error: unknown) => current && setState({ data: null, error })
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
