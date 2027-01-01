import { useState } from "react";

export function useSignOut(endSession: () => Promise<void>, dirty: boolean) {
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    setConfirmSignOut(false);
    setSigningOut(true);
    setSignOutError("");
    try {
      await endSession();
    } catch {
      setSignOutError("Sign out could not be completed. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return {
    signingOut,
    signOutError,
    confirmSignOut,
    request: () => (dirty ? setConfirmSignOut(true) : void signOut()),
    cancel: () => setConfirmSignOut(false),
    confirm: () => void signOut(),
  };
}
