export interface SafeErrorDiagnostic {
  readonly errorType: string;
  readonly errorCode?: string;
  readonly sqlState?: string;
}

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  const pending = [error];
  const seen = new Set<object>();
  while (pending.length && chain.length < 5) {
    const current = pending.shift();
    if (typeof current !== "object" || current === null || seen.has(current))
      continue;
    seen.add(current);
    chain.push(current);
    const wrapped = current as {
      readonly cause?: unknown;
      readonly originalError?: unknown;
    };
    if (wrapped.cause !== undefined) pending.push(wrapped.cause);
    if (wrapped.originalError !== undefined)
      pending.push(wrapped.originalError);
  }
  return chain;
}

export function sqlStateFromError(error: unknown): string | undefined {
  for (const current of errorChain(error)) {
    const code = (current as { readonly code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

export function fastifyCodeFromError(error: unknown): string | undefined {
  for (const current of errorChain(error)) {
    const code = (current as { readonly code?: unknown }).code;
    if (typeof code === "string" && /^FST_ERR_[A-Z0-9_]{1,56}$/.test(code))
      return code;
  }
  return undefined;
}

/** Returns only bounded metadata suitable for server logs; never message/stack. */
export function safeErrorDiagnostic(error: unknown): SafeErrorDiagnostic {
  const errorType =
    error instanceof Error ? error.constructor.name : typeof error;
  const safeErrorType = /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(errorType)
    ? errorType
    : "UnknownError";

  const sqlState = sqlStateFromError(error);
  const errorCode = fastifyCodeFromError(error);
  return {
    errorType: safeErrorType,
    ...(errorCode ? { errorCode } : {}),
    ...(sqlState ? { sqlState } : {}),
  };
}
