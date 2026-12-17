import { useCallback, useEffect, useState } from 'react';

// Every screen that used to read data instantly while drawing now asks for it and shows
// Loading / Error / the data. This hook is the one pattern all 50 screens are converted to.
export function useAsync(load, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const start = useCallback(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (data) => live && setState({ data, loading: false, error: null }),
      (error) => live && setState({ data: null, loading: false, error }),
    );
    return () => { live = false; };
  }, deps);
  useEffect(() => start(), [start]);
  return { ...state, reload: start };
}
