import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { renderSVG } from "uqr";
import { safeQrDataUri, totpSecret } from "./qr";
import { ApiError, type Api, Field, Notice, errorMessage } from "./shared";

// One authenticator per person, enrolment state comes from the session.
export function NeonMfaPanel({
  api,
  enrolled,
  verified,
  compact = false,
}: {
  api: Api;
  enrolled: boolean;
  verified: () => void;
  // The surrounding dialog already says why a code is needed.
  compact?: boolean;
}) {
  const [setup, setSetup] = useState<{ qr: string | undefined; secret: string }>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function enroll() {
    setBusy(true);
    setError("");
    try {
      const { totpURI } = await api<{ totpURI: string }>("/api/auth/mfa/enroll", {});
      const secret = totpSecret(totpURI);
      if (!secret) throw new Error("Authenticator setup could not be read. Try again.");
      // Rendered in the browser so the setup key never leaves this page.
      const svg = renderSVG(totpURI);
      setSetup({ qr: safeQrDataUri(`data:image/svg+xml,${encodeURIComponent(svg)}`), secret });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/mfa/verify", { code });
      setCode("");
      setSetup(undefined);
      verified();
    } catch (cause) {
      setCode("");
      const status = cause instanceof ApiError ? cause.status : 0;
      setError(
        status === 400
          ? "That code is incorrect or has expired. Enter the newest code in your app."
          : status === 403
            ? "That code was already used. Wait for the next code in your app."
            : errorMessage(cause),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="admin-mfa">
      {!compact && (
        <>
          <h1>Verify your authenticator</h1>
          <p>Enter the six-digit code from your authenticator app to finish signing in.</p>
        </>
      )}
      {error && <Notice error>{error}</Notice>}
      {!enrolled && !setup && (
        <>
          <p>
            Set up an authenticator app to finish securing your chapter account. If you started
            setup earlier but did not finish, setting up again replaces the unfinished key.
          </p>
          <Button disabled={busy} onClick={enroll}>
            {busy ? "Preparing…" : "Set up authenticator"}
          </Button>
        </>
      )}
      {setup && (
        <div className="admin-enrollment">
          <h3>Connect your authenticator</h3>
          <p>
            Scan this code in your authenticator app, or enter the setup key manually. Keep this key
            private. It is shown only once.
          </p>
          {setup.qr ? (
            <img src={setup.qr} alt="Authenticator setup QR code" width={220} height={220} />
          ) : (
            <Notice error>The QR image could not be displayed. Use the setup key below.</Notice>
          )}
          <Field label="Authenticator setup key">
            {(id) => <Input id={id} value={setup.secret} readOnly autoComplete="off" />}
          </Field>
        </div>
      )}
      {(enrolled || setup) && (
        <form onSubmit={verify}>
          <Field label="Six-digit authenticator code" required>
            {(id) => (
              <Input
                id={id}
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              />
            )}
          </Field>
          <Button type="submit" disabled={busy || !/^\d{6}$/.test(code)}>
            {busy ? "Verifying…" : "Verify code"}
          </Button>
        </form>
      )}
    </section>
  );
}
