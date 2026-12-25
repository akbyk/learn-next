# React Hooks

`useEffect` runs after paint and cleans up before the next run. A missing dependency gives a stale closure.

`useMemo` and `useCallback` only help when the child is memoised or the work is expensive. Custom hooks share logic, not state.
