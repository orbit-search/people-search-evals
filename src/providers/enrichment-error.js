export class EnrichmentError extends Error {
  /** @param {string} code @param {boolean} [retryable] */
  constructor(code, retryable = false) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}
