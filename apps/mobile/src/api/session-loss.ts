/**
 * A 401 ends the session only when one was sent. A 401 to a request without
 * one — a wrong PIN on login-pin — is the server's answer, not a lost session.
 */
export function isSessionLoss(status: number, sentToken: boolean): boolean {
  return status === 401 && sentToken;
}
