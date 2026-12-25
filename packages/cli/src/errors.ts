/** A problem with what the user typed or with their repo. Printed without a stack trace. */
export class UsageError extends Error {
  override name = 'UsageError';
}
