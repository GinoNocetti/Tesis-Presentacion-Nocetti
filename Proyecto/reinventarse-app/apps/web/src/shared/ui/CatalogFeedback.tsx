import type { ReactNode } from "react";
import { FeedbackProvider } from "./Feedback.js";
import "./catalog-feedback.css";

export function CatalogFeedback({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <div className="shop-feedback">
      <FeedbackProvider>{children}</FeedbackProvider>
    </div>
  );
}
