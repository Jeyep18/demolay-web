export const MAX_FILE_BYTES: number;
export const MAX_BODY_BYTES: number;
export class ImageRequestError extends Error {
  status: number;
  constructor(message: string, status?: number);
}
export function inspectImage(data: Uint8Array): {
  format: "PNG" | "WEBP" | "JPEG";
  mime: string;
  width: number;
  height: number;
};
export function uploadFields(form: FormData): { file: File; alt: string; caption: string };
