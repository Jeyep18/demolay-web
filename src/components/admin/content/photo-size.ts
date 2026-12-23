// The limits of src/server/image-validation.mjs.
const maxBytes = 5 * 1024 * 1024;
const maxPixels = 20_000_000;

export const needsShrinking = (bytes: number, width: number, height: number) =>
  bytes > maxBytes || width * height > maxPixels || Math.max(width, height) > 20_000;
export function fitWithin(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
