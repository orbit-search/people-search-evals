export class EnrichmentError extends Error {
  /** @param {string} code @param {boolean} [retryable] @param {string} [providerCode] */
  constructor(code, retryable = false, providerCode) {
    super(code);
    this.code = code;
    this.retryable = retryable;
    if (providerCode) this.providerCode = providerCode;
  }
}
