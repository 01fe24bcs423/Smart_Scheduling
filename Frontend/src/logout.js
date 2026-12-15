export async function logoutAfterServerConfirmation(apiLogout, clearAuthenticatedState) {
  const result = await apiLogout();
  if (result?.ok !== true) {
    const error = new Error(result?.error || 'The server did not confirm logout.');
    error.status = 502;
    throw error;
  }
  clearAuthenticatedState();
}

export function logoutFailureMessage(error) {
  if (Number.isInteger(error?.status)) {
    return `Logout failed (HTTP ${error.status}): ${error.message}. You are still signed in.`;
  }
  return `Could not reach the server to log out. You are still signed in. ${error?.message || 'Check your connection and try again.'}`;
}
