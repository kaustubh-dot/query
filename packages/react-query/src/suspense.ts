import { noop } from '@tanstack/query-core'
import * as React from 'react'
import { QueryErrorResetBoundaryContext } from './QueryErrorResetBoundary'
import type {
  DefaultedQueryObserverOptions,
  Query,
  QueryClient,
  QueryObserverResult,
} from '@tanstack/query-core'
import type { QueryErrorResetBoundaryState } from './QueryErrorResetBoundary'
import type { AnyUseBaseQueryOptions } from './types'

type SuspenseOptions = DefaultedQueryObserverOptions<any, any, any, any, any>
type SuspenseResult = QueryObserverResult<any, any>

/** React reads `status` to see without waiting whether a promise has settled. */
type SuspensePromise = Promise<void> & { status?: string }

/** The query keeps the promise for all components that wait for its data. */
type SuspenseQuery = Query<any, any, any, any> & {
  suspensePromise?: SuspensePromise
}

/**
 * Defaults the options of a query for a hook that uses Suspense. Raises `staleTime` and a numeric
 * `gcTime` to at least 1000ms, so a component that remounts after suspending doesn't refetch right
 * away or find the query garbage collected. A `'static'` `staleTime` is kept as is.
 * @param options - The options passed to the calling hook.
 * @param client - The client that owns the query.
 * @returns The defaulted options.
 */
export const getSuspenseOptions = <TOptions extends AnyUseBaseQueryOptions>(
  options: TOptions,
  client: QueryClient,
): TOptions => {
  // Keeps `'static'` and `undefined`, because comparing them with a number is always false.
  const atLeastOneSecond = <T>(time: T): T =>
    (typeof time === 'function'
      ? (query: Query) => atLeastOneSecond(time(query) ?? 0)
      : (time as number) < 1000
        ? 1000
        : time) as T

  const defaultedOptions: SuspenseOptions = client.defaultQueryOptions({
    ...options,
    enabled: true,
    throwOnError: false,
  })

  defaultedOptions.gcTime = atLeastOneSecond(defaultedOptions.gcTime)
  defaultedOptions.staleTime = atLeastOneSecond(defaultedOptions.staleTime ?? 0)
  return defaultedOptions as TOptions
}

/**
 * Fetches a query that has nothing to show yet or shows placeholder data. A fetch that was started
 * by an earlier render is reused. A query that failed is only fetched again after the error boundary
 * has been reset.
 * @param result - The result for this render.
 * @param defaultedOptions - The options of the query.
 * @param client - The client that owns the query.
 * @param errorResetBoundary - The state of the nearest `QueryErrorResetBoundary`.
 * @returns A promise for `use` that ends when there is data or the fetch settles, or `undefined` if there
 * was nothing to wait for.
 * @throws {Error} The query error if there is no data to show and the error boundary hasn't been reset.
 */
export function getSuspensePromise(
  result: SuspenseResult,
  defaultedOptions: SuspenseOptions,
  client: QueryClient,
  errorResetBoundary: QueryErrorResetBoundaryState,
): SuspensePromise | undefined {
  const queryCache = client.getQueryCache()
  const query: SuspenseQuery = queryCache.build(client, defaultedOptions)
  let promise = query.suspensePromise
  const isSettled = promise?.status === 'fulfilled'

  if (query.state.data !== undefined) {
    if (result.isError && result.data === undefined) {
      // `select` failed. A reset doesn't help here, because it only lets the query fetch again.
      throw result.error
    }
  } else if (query.state.status === 'error' && !errorResetBoundary.isReset) {
    throw query.state.error
  } else if (result.isEnabled) {
    if (result.data === undefined) {
      if (!promise || isSettled) {
        // Retry the render when there is data or the fetch settles, even on failure.
        promise = new Promise<void>((resolve) => {
          const unsubscribe = queryCache.subscribe(() => {
            if (query.state.data !== undefined) {
              resolve()
            }
          })
          query
            .fetch(defaultedOptions)
            .catch(noop)
            .then(unsubscribe)
            .then(resolve)
        }).then(() => {
          promise!.status = 'fulfilled'
        })
        query.suspensePromise = promise
      }
      query.promise?.catch(() => {
        errorResetBoundary.isReset = false
      })
      return promise
    }
    if (result.isFetching) {
      // The hook returns placeholder data. Its render may never be committed, so fetch now.
      query.fetch(defaultedOptions).catch(noop)
    }
  }

  // When React repeats a suspended render, it matches the calls of `use` by their order. Without a
  // call for this settled promise, the next query would get it and render without data.
  return isSettled ? promise : undefined
}

/**
 * Suspends or throws until every query has data.
 * @param results - The results of the queries.
 * @param queries - The options of the queries.
 * @param client - The client that owns the queries.
 */
export const useReadSuspense = (
  results: Array<SuspenseResult>,
  queries: Array<SuspenseOptions>,
  client: QueryClient,
) => {
  const errorResetBoundary = React.use(QueryErrorResetBoundaryContext)
  const promises = results.map((result, index) =>
    getSuspensePromise(result, queries[index]!, client, errorResetBoundary),
  )

  // Start every fetch before calling use(), because use() suspends immediately.
  for (const promise of promises) {
    while (promise) {
      React.use(promise as Promise<void>)
      if (promise.status === 'fulfilled') {
        break
      }
      // The fetch of an earlier try was cancelled. React matches the calls of `use` by their order, so
      // that call returned for the old promise. The next one waits for the new promise.
    }
  }
}
