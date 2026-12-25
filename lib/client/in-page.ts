/**
 * Change the address of the page someone is already on: a tab, a filter, an open item. The browser does it at once and
 * `useSearchParams` follows, where the router would ask the server for the same page again first.
 */
export const inPage = {
  push: (url: string) => window.history.pushState(null, "", url),
  replace: (url: string) => window.history.replaceState(null, "", url),
};
