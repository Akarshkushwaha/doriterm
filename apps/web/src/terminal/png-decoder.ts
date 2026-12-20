/** A decoded image: straight (not premultiplied) RGBA, row by row. */
export interface Rgba {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Decodes a PNG; null if it is not one, or is too big to hold decoded. */
export type PngDecoder = (png: Uint8Array) => Promise<Rgba | null>;

/** The Ghostty engine keeps at most this many image bytes per terminal (ghostty/0005's default capacity). */
export const MAX_DECODED_BYTES = 32 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Ancillary chunks that change no pixel: text, a timestamp, the physical pixel size. */
const INERT_CHUNKS = new Set(["tEXt", "zTXt", "tIME", "pHYs"]);
/** Pixel formats a frame becomes RGBA from by moving bytes, with no YUV arithmetic. */
const RGB_FORMATS = new Set<VideoPixelFormat | null>(["RGBA", "RGBX", "BGRA", "BGRX"]);
const latin1 = new TextDecoder("latin1");

/** The width and height a PNG's header declares, or null if it is not a PNG. */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
  if (png.byteLength < 24 || PNG_SIGNATURE.some((byte, index) => png[index] !== byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Whether the PNG's samples are its pixels as they stand: one frame (no acTL) of 8-bit RGB with no alpha, no tRNS, no
 * color tagging (iCCP, sRGB, gAMA, cHRM, cICP...) and no orientation (eXIf). Any chunk not known to change nothing
 * rules it out, so a decoder that converts nothing gives exactly the bytes any other decoder gives.
 */
function plainRgb(png: Uint8Array): boolean {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let data = false;
  for (let at = PNG_SIGNATURE.length; at + 12 <= png.byteLength; at += 12 + view.getUint32(at)) {
    const type = latin1.decode(png.subarray(at + 4, at + 8));
    if (at === PNG_SIGNATURE.length) {
      // IHDR's 13 bytes: bit depth 8, color type 2 (RGB), compression 0, filter 0, interlace 0 or 1 (Adam7).
      const [depth, color, compression, filter, interlace] = png.subarray(at + 16, at + 21);
      const rgb8 =
        depth === 8 && color === 2 && compression === 0 && filter === 0 && (interlace === 0 || interlace === 1);
      if (type !== "IHDR" || view.getUint32(at) !== 13 || !rgb8) return false;
    } else if (type === "IEND") return data;
    else if (type === "IDAT") data = true;
    else if (!INERT_CHUNKS.has(type)) return false;
  }
  return false;
}

/** The frame as RGBA, if it is the PNG's whole image in an RGB format and the browser converts as it copies. */
async function copiedRgba(image: VideoFrame, width: number, height: number): Promise<Rgba | null> {
  // A browser that does not know copyTo's `format` never reads it, and would copy BGRA as it is.
  let converts = false;
  const bytes = image.allocationSize({
    get format(): VideoPixelFormat {
      converts = true;
      return "RGBA";
    },
  });
  if (!converts || !RGB_FORMATS.has(image.format) || bytes !== width * height * 4) return null;
  const rgba = new Uint8Array(bytes);
  await image.copyTo(rgba, { format: "RGBA" });
  return { width, height, rgba };
}

/**
 * A plain RGB PNG decoded by WebCodecs with no color conversion and copied out as RGBA, at its full size: the bytes a
 * canvas reads back for it, with no canvas. Null where there is no ImageDecoder, or it refuses the PNG or the copy.
 */
async function webCodecsRgba(png: Uint8Array, width: number, height: number): Promise<Rgba | null> {
  if (typeof ImageDecoder === "undefined" || !plainRgb(png)) return null;
  try {
    const decoder = new ImageDecoder({ type: "image/png", data: png, colorSpaceConversion: "none" });
    try {
      const { image } = await decoder.decode();
      try {
        return await copiedRgba(image, width, height);
      } finally {
        image.close();
      }
    } finally {
      decoder.close();
    }
  } catch {
    // Whatever WebCodecs refuses, the canvas decodes as before.
    return null;
  }
}

/**
 * Decodes a PNG with the browser's own decoder (any bit depth, palette or interlacing it reads): a plain RGB one
 * through WebCodecs, which needs no canvas, and any other, or one WebCodecs refuses, through a canvas.
 */
export const browserPngDecoder: PngDecoder = async (png) => {
  const size = pngSize(png);
  if (size === null || size.width * size.height * 4 > MAX_DECODED_BYTES) return null;
  const plain = await webCodecsRgba(png, size.width, size.height);
  if (plain !== null) return plain;
  try {
    const bitmap = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    try {
      const { width, height } = bitmap;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (context === null) return null;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
};
