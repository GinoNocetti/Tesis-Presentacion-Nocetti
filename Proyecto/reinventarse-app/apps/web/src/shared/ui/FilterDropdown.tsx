import type { ComponentProps } from "react";

export function FilterDropdown({
  className,
  onKeyDown,
  ...props
}: ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={className ? "filter-dropdown " + className : "filter-dropdown"}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        // Escape dismisses the picker before an enclosing filter panel or dialog.
        if (
          event.key === "Escape" &&
          CSS.supports("selector(:open)") &&
          event.currentTarget.matches(":open")
        ) {
          event.stopPropagation();
        }
      }}
    />
  );
}
