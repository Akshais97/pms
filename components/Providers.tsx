"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ApiClientError } from "@/lib/client/api";

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            gcTime: 30 * 60_000, // Coming back to a page shows what it had, and refreshes it.
            refetchOnWindowFocus: true,
            // Retry safe reads on transient failures only.
            retry: (n, e) => n < 2 && !(e instanceof ApiClientError && e.status >= 400 && e.status < 500),
          },
          mutations: { retry: false },
        },
      }),
  );
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}
