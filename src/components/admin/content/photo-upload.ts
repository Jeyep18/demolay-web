import { fitWithin, needsShrinking } from "./photo-size.ts";
import { ApiError, errorMessage, type Api, type Media } from "../shared";

export type PhotoDetails = { file: File; alt: string; caption: string; rights: boolean };
export const photoTypes = "image/jpeg,image/png,image/webp";
export const photoHint = "JPEG, PNG or WebP. A very large photo is made smaller for you.";
// Beyond this a phone may run out of memory while opening the photo.
const maxChosenBytes = 60 * 1024 * 1024;

export type ReadyPhoto = { file: File; shrunk: boolean } | { problem: string };

// Checks a chosen file before anything is sent, and makes a smaller copy when it is over the limits.
export async function preparePhoto(file: File): Promise<ReadyPhoto> {
  if (!photoTypes.split(",").includes(file.type))
    return { problem: "Choose a JPEG, PNG or WebP photo." };
  if (file.size > maxChosenBytes)
    return { problem: "This photo is over 60 MB. Save a smaller copy, then choose that one." };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { problem: "This file could not be read as a photo. Choose another one." };
  }
  try {
    if (!needsShrinking(file.size, bitmap.width, bitmap.height)) return { file, shrunk: false };
    for (const [side, quality] of [
      [4096, 0.9],
      [4096, 0.8],
      [3000, 0.8],
      [2000, 0.75],
    ] as const) {
      const canvas = document.createElement("canvas");
      Object.assign(canvas, fitWithin(bitmap.width, bitmap.height, side));
      const context = canvas.getContext("2d");
      if (!context) break;
      // JPEG has no transparency; without this, clear areas would turn black.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/jpeg", quality),
      );
      if (blob && !needsShrinking(blob.size, canvas.width, canvas.height)) {
        const name = `${file.name.replace(/\.[^.]*$/, "")}.jpg`;
        return { file: new File([blob], name, { type: "image/jpeg" }), shrunk: true };
      }
    }
  } finally {
    bitmap.close();
  }
  return { problem: "This photo could not be made smaller here. Save a smaller copy yourself." };
}
export function uploadPhoto(api: Api, { file, alt, caption, rights }: PhotoDetails) {
  const body = new FormData();
  body.set("file", file);
  body.set("alt", alt.trim());
  body.set("caption", caption.trim());
  body.set("rightsConfirmed", String(rights));
  return api<Media>("/api/admin/media/upload", body);
}
export const uploadError = (cause: unknown) =>
  cause instanceof ApiError && cause.status === 429
    ? "Too many uploads. You can add up to 30 photos an hour."
    : cause instanceof ApiError
      ? errorMessage(cause)
      : "The photo could not be uploaded. Check your connection and try again.";
export const photoUrl = (id: string) => `/api/admin/media/preview?id=${encodeURIComponent(id)}`;
