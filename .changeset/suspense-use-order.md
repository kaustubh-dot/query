---
'@tanstack/react-query': patch
---

Fix `useSuspenseQuery` and `useSuspenseQueries` rendering with `data: undefined` when a component suspends more than once, for example during server rendering with two suspense queries in one component.

Once a query has suspended a component, every component with a Suspense hook for it calls React's `use()` in each render, also one that mounts later. In tests, await `act` when you update such a component. Otherwise React can skip lower-priority work, for example the new value of `useDeferredValue`.
