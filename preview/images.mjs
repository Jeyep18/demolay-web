// Drawn sample photographs and stand-ins for the two Cloudflare services the admin uses.
// The preview keeps the uploaded file itself and shows that, because nothing here can convert images.
import { crc32, deflateSync } from "node:zlib";

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

// A plain landscape: sky, sun, two hills. Colours vary so photos can be told apart.
export function samplePhoto(index, width = 960, height = 640) {
  const hue = [
    [126, 170, 205, 58, 96, 82],
    [214, 184, 138, 94, 84, 70],
    [150, 160, 196, 48, 68, 104],
    [196, 170, 176, 104, 70, 88],
  ][index % 4];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const sunX = width * (0.25 + 0.15 * (index % 4));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const far = height * (0.62 + 0.08 * Math.sin((x / width) * 5 + index));
      const near = height * (0.78 + 0.07 * Math.sin((x / width) * 3 + index * 2 + 1));
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const sun = (x - sunX) ** 2 + (y - height * 0.28) ** 2 < (height * 0.09) ** 2;
      for (let c = 0; c < 3; c++) {
        const sky = hue[c] + (y / height) * 45;
        const land = hue[c + 3];
        raw[at + c] = Math.min(
          255,
          y > near ? land * 0.75 : y > far ? land * 1.2 : sun ? 250 : sky,
        );
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Just enough WebP header for the real upload checks to read the width and height.
function webpHeader(width, height) {
  const le = (n, bytes) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255);
  const bits = (width - 1) | ((height - 1) << 14);
  const part = (tag, data) => [
    ...Buffer.from(tag),
    ...le(data.length, 4),
    ...data,
    ...(data.length % 2 ? [0] : []),
  ];
  const body = [
    ...Buffer.from("WEBP"),
    ...part("VP8X", [0, 0, 0, 0, ...le(width - 1, 3), ...le(height - 1, 3)]),
    ...part("VP8L", [
      0x2f,
      bits & 255,
      (bits >> 8) & 255,
      (bits >> 16) & 255,
      (bits >>> 24) & 31,
      0,
    ]),
  ];
  return new Uint8Array([...Buffer.from("RIFF"), ...le(body.length, 4), ...body]);
}

export function createStorage() {
  const files = new Map();
  return {
    MEDIA: {
      async put(key, value) {
        files.set(key, new Uint8Array(value));
      },
      async get(key) {
        const original = key.replace(/^derivatives\/(.+)\.webp$/, "originals/$1");
        const value = files.get(original) ?? files.get(key);
        return value ? new Blob([value]).stream() : null;
      },
      async delete(key) {
        files.delete(key);
      },
    },
    IMAGES: {
      input() {
        let size = { width: 1, height: 1 };
        const chain = {
          transform(options) {
            size = options;
            return chain;
          },
          async output() {
            return { response: () => new Response(webpHeader(size.width, size.height)) };
          },
        };
        return chain;
      },
    },
  };
}
