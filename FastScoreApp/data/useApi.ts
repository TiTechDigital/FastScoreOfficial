import { useEffect, useState, useRef } from 'react';

type State<T> = { data: T | null; loading: boolean; error: boolean };

// Runs an async loader, tracks {data, loading, error}. `deps` re-run it.
// Never throws to the screen — screens fall back to synthetic data on error.
export function useApi<T>(loader: () => Promise<T>, deps: any[]): State<T> {
  const [state, setState] = useState<State<T>>({ data: null, loading: true, error: false });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    loader()
      .then((data) => { if (alive.current) setState({ data, loading: false, error: false }); })
      .catch(() => { if (alive.current) setState({ data: null, loading: false, error: true }); });
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

// Same idea for a loader that answers more than once — the Home feed emits the
// union again every time one of its three sources lands, so the list paints off
// the fastest one instead of blocking on the slowest.
//
// `start` gets an emit callback and returns a cancel function. Passing null for
// `start` parks the hook (a screen that is on a different tab this render still
// has to call it — hooks cannot be conditional).
//
// `loading` clears on the first emit, not the last: the list is on screen and
// usable while the remaining sources are still arriving.
export function useStream<T>(start: ((emit: (value: T) => void) => () => void) | null, deps: any[]): State<T> {
  const [state, setState] = useState<State<T>>({ data: null, loading: !!start, error: false });
  useEffect(() => {
    if (!start) { setState({ data: null, loading: false, error: false }); return; }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: false }));
    let cancel = () => {};
    try {
      cancel = start((value) => { if (alive) setState({ data: value, loading: false, error: false }); });
    } catch {
      setState({ data: null, loading: false, error: true });
    }
    return () => { alive = false; cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
