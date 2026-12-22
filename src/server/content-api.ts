// Phase 4 content and media routes for the Neon admin Worker. Every handler runs after requireStaff;
// authorisation, validation of content and the storage ceiling live in db/migrations/0008.
import { z } from "zod";
import { actionSchema, contentKindSchema, saveContentSchema } from "../lib/cms-schema.ts";
// shortcut: shared with the Supabase image function until cutover; move into src/server when supabase/ is removed.
import {
  ImageRequestError,
  MAX_BODY_BYTES,
  inspectImage,
  uploadFields,
} from "../../supabase/functions/cms-images/validation.mjs";
import { HttpError, boundedJson, json, limitedBody, secureHeaders } from "./http.ts";
import type { StaffRoute } from "./staff-auth.ts";

type R2Object = { body: ReadableStream };
export type MediaBucket = {
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2Object | null>;
  delete(keys: string | string[]): Promise<void>;
};
type ImageChain = {
  transform(options: Record<string, unknown>): ImageChain;
  output(options: { format: string; quality?: number }): Promise<{ response(): Response }>;
};
export type ImagesBinding = { input(stream: ReadableStream): ImageChain };
export type ContentEnv = { MEDIA?: MediaBucket; IMAGES?: ImagesBinding };

const MAX_SIDE = 4096;
const MAX_DERIVATIVE_PIXELS = 16_000_000;
const MAX_BYTES = 5 * 1024 * 1024;

const hex = async (data: Uint8Array<ArrayBuffer>) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");

// The Images binding does not expose a metadata option, so EXIF and XMP chunks are removed here
// before a derivative can ever be published. Colour profiles (ICCP) are kept.
export function stripWebpMetadata(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (at: number) => String.fromCharCode(...data.subarray(at, at + 4));
  if (data.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WEBP")
    throw new HttpError(503, "Image processing returned an unexpected result.");
  const kept: Uint8Array[] = [];
  let offset = 12;
  while (offset + 8 <= data.length) {
    const kind = tag(offset);
    const end = offset + 8 + view.getUint32(offset + 4, true);
    const next = end + ((end - offset) % 2);
    if (end > data.length)
      throw new HttpError(503, "Image processing returned an unexpected result.");
    if (kind !== "EXIF" && kind !== "XMP ") {
      const chunk = data.slice(offset, Math.min(next, data.length));
      if (kind === "VP8X") chunk[8] = chunk[8]! & ~0x0c; // clear the EXIF and XMP flags
      kept.push(chunk);
    }
    offset = next;
  }
  const size = kept.reduce((sum, chunk) => sum + chunk.length, 4);
  const result = new Uint8Array(size + 8);
  result.set(data.subarray(0, 12));
  new DataView(result.buffer).setUint32(4, size, true);
  let at = 12;
  for (const chunk of kept) {
    result.set(chunk, at);
    at += chunk.length;
  }
  return result;
}

const pageSchema = z.coerce.number().int().min(1).max(10000);
const idSchema = z.string().uuid();

export function contentRoutes(env: ContentEnv): StaffRoute[] {
  const bindings = () => {
    if (!env.MEDIA || !env.IMAGES)
      throw new HttpError(503, "Image storage is not configured. Contact the site owner.");
    return { media: env.MEDIA, images: env.IMAGES };
  };
  return [
    async ({ path, method, request, token, call }) => {
      const url = new URL(request.url);
      if (method === "GET") {
        if (path === "/api/admin/content")
          return json(
            await call(
              "list_content",
              token,
              contentKindSchema.parse(url.searchParams.get("kind") ?? "event"),
              (url.searchParams.get("q") ?? "").slice(0, 100),
              pageSchema.parse(url.searchParams.get("page") ?? 1),
            ),
          );
        if (path === "/api/admin/media") return json(await call("list_media", token));
        if (path === "/api/admin/media/preview") {
          const key = (await call(
            "media_derivative_key",
            token,
            idSchema.parse(url.searchParams.get("id")),
          )) as string;
          const object = await bindings().media.get(key);
          if (!object) throw new HttpError(404, "Image not found.");
          return new Response(object.body, {
            headers: { ...secureHeaders, "Content-Type": "image/webp" },
          });
        }
        return undefined;
      }
      if (path === "/api/admin/content") {
        const b = saveContentSchema.parse(await boundedJson(request));
        return json(
          await call(
            "save_content",
            token,
            b.id ?? null,
            b.kind,
            b.slug,
            b.title,
            JSON.stringify(b.payload),
            b.mediaIds,
            b.expectedVersion ?? null,
          ),
        );
      }
      if (path === "/api/admin/content/action") {
        const b = actionSchema.parse(await boundedJson(request));
        return json(
          await call("transition_content", token, b.id, b.expectedVersion, b.action, b.reason),
        );
      }
      if (path === "/api/admin/media/upload") return json(await upload(request, token, call));
      return undefined;
    },
  ];

  async function upload(
    request: Request,
    token: string,
    call: (fn: string, ...args: unknown[]) => Promise<unknown>,
  ) {
    const { media, images } = bindings();
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data"))
      throw new HttpError(415, "Send the image as a form upload.");
    const body = await limitedBody(request, MAX_BODY_BYTES);
    let form: FormData;
    try {
      form = await new Response(body as BodyInit, { headers: { "content-type": type } }).formData();
    } catch {
      throw new ImageRequestError("The upload could not be read. Try again.");
    }
    const { file, alt, caption } = uploadFields(form);
    const original = new Uint8Array(await file.arrayBuffer());
    const info = inspectImage(original);
    // Quota and storage ceiling are checked before any storage or conversion work.
    await call("begin_media_upload", token, original.length);

    const scale = Math.min(
      1,
      MAX_SIDE / info.width,
      MAX_SIDE / info.height,
      Math.sqrt(MAX_DERIVATIVE_PIXELS / (info.width * info.height)),
    );
    const box = {
      width: Math.max(1, Math.floor(info.width * scale)),
      height: Math.max(1, Math.floor(info.height * scale)),
    };
    let derivative: Uint8Array<ArrayBuffer>;
    try {
      const output = await images
        .input(new Blob([original]).stream())
        .transform({ ...box, fit: "scale-down" })
        .output({ format: "image/webp", quality: 82 });
      const response = output.response();
      if (!response.ok) throw new Error("Image conversion failed");
      derivative = stripWebpMetadata(new Uint8Array(await response.arrayBuffer()));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "The image could not be processed. Try again later.");
    }
    const size = inspectImage(derivative);
    if (
      size.format !== "WEBP" ||
      derivative.length > MAX_BYTES ||
      size.width > MAX_SIDE ||
      size.height > MAX_SIDE
    )
      throw new HttpError(503, "Image processing returned an unexpected result.");

    const id = crypto.randomUUID();
    const keys = [`originals/${id}`, `derivatives/${id}.webp`];
    await media.put(keys[0]!, original, { httpMetadata: { contentType: info.mime } });
    try {
      await media.put(keys[1]!, derivative, { httpMetadata: { contentType: "image/webp" } });
      return await call(
        "register_media",
        token,
        id,
        alt,
        caption,
        size.width,
        size.height,
        await hex(original),
        original.length,
        await hex(derivative),
        derivative.length,
      );
    } catch (error) {
      // Nothing is kept in storage unless the database registered it.
      await media.delete(keys).catch(() => {});
      throw error;
    }
  }
}
