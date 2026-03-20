export class AuthError extends Error {}
export class APIError extends Error {}
export class GeminiError extends Error {}
export class TimeoutError extends GeminiError {}
export class UsageLimitExceeded extends GeminiError {}
export class ModelInvalid extends GeminiError {}
export class TemporarilyBlocked extends GeminiError {}
