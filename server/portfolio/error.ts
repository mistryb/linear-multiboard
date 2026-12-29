export type ErrorCode = 'invalid_input' | 'unknown_metric' | 'unknown_type' | 'unknown_field' | 'not_found' | 'internal_error'

/**
 * A failed tool call, in the contract's words. The message goes to the caller, so it never holds SQL,
 * record text, or the names of hidden fields and types.
 */
export class PortfolioError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly field?: string,
    readonly allowed?: string[],
  ) {
    super(message)
  }

  toObject() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.field === undefined ? {} : { field: this.field }),
        ...(this.allowed === undefined ? {} : { allowed: this.allowed }),
      },
    }
  }
}

export const invalid = (message: string, field?: string, allowed?: string[]) => new PortfolioError('invalid_input', message, field, allowed)
