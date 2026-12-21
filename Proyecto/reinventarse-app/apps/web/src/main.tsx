import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.js";
import { ErrorBoundary } from "./app/ErrorBoundary.js";
import "./styles.css";
import "./shared/ui/dialog-motion.css";

const themeColor = getComputedStyle(document.documentElement)
  .getPropertyValue("--color-canvas")
  .trim();
document
  .querySelector('meta[name="theme-color"]')
  ?.setAttribute("content", themeColor);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
      gcTime: 60_000,
    },
  },
});

const container = document.getElementById("root");
if (!container)
  throw new Error("No se encontró el contenedor de la aplicación.");

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
