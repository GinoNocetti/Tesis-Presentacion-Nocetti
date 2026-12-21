import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // No se registran mensajes ni componentes para evitar filtrar datos del usuario.
    void _error;
    void _info;
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <main className="page-shell" role="alert">
          <section
            className="surface-card auth-card"
            aria-labelledby="unexpected-error-title"
          >
            <p className="eyebrow">Reinventarse</p>
            <h1 id="unexpected-error-title">
              No pudimos mostrar esta pantalla
            </h1>
            <p>
              Volvé a intentar. El detalle técnico no se muestra en esta página.
            </p>
            <button
              className="button"
              type="button"
              onClick={() => window.location.reload()}
            >
              Volver a cargar
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
