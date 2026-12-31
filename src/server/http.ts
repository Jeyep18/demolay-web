// HTTP helpers for the staff API.
const MAX_JSON = 256 * 1024;
export const secureHeaders = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};
export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: secureHeaders });
export class HttpError extends Error {
  readonly status: number;
  readonly operation: string | undefined;
  constructor(
    status: number,
    message: string,
    { cause, operation }: { cause?: unknown; operation?: string } = {},
  ) {
    super(message, { cause });
    this.status = status;
    this.operation = operation;
  }
}
export function cookiesFrom(request: Request): { name: string; value: string }[] {
  return (request.headers.get("cookie") ?? "").split(";").flatMap((piece) => {
    const at = piece.indexOf("=");
    if (at < 1) return [];
    try {
      return [{ name: piece.slice(0, at).trim(), value: decodeURIComponent(piece.slice(at + 1)) }];
    } catch {
      return [];
    }
  });
}
export function validMutation(request: Request, origin: string, csrf: string | undefined): boolean {
  return (
    request.headers.get("origin") === origin &&
    !!csrf &&
    csrf.length >= 32 &&
    request.headers.get("X-CSRF-Token") === csrf
  );
}
export async function boundedJson(request: Request): Promise<unknown> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
    throw new HttpError(415, "Send this form as JSON.");
  const bytes = await limitedBody(request, MAX_JSON);
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, "The form could not be read. Reload and try again.");
  }
}
export async function limitedBody(request: Request, max: number): Promise<Uint8Array> {
  if (Number(request.headers.get("content-length")) > max)
    throw new HttpError(413, "This upload or form is too large.");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new HttpError(413, "This upload or form is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
