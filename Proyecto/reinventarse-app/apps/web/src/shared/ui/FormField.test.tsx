// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FormField } from "./FormField.js";

describe("FormField accessibility", () => {
  it("associates its label, hint and validation error with the input", () => {
    render(
      <FormField
        id="test-email"
        label="Correo de prueba"
        type="email"
        hint="Usá una identidad sintética."
        errorMessage="Ingresá un correo válido."
        required
      />,
    );

    const input = screen.getByRole("textbox", { name: "Correo de prueba" });
    expect(input).toBeRequired();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute(
      "aria-describedby",
      "test-email-hint test-email-error",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ingresá un correo válido.",
    );
  });

  it("does not create an empty described-by reference", () => {
    render(<FormField id="test-name" label="Nombre de prueba" />);
    expect(
      screen.getByRole("textbox", { name: "Nombre de prueba" }),
    ).not.toHaveAttribute("aria-describedby");
  });
});
