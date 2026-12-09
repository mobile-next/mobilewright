import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** Decoded pixels, four bytes (red, green, blue, alpha) per pixel, rows top to bottom. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Buffer;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPE_RGB = 2;
const COLOR_TYPE_RGBA = 6;
const RGBA_CHANNELS = 4;

interface PngHeader {
  width: number;
  height: number;
  channels: number;
}

// Far above any phone or tablet screenshot; keeps a broken or hostile image from using up memory.
const MAX_PIXELS = 64_000_000;

/**
 * Decode the PNGs that device screenshots come as: 8 bits per channel, RGB or RGBA, not interlaced.
 * Anything else throws, so a screenshot is never compared against wrongly decoded pixels.
 * Checksums are not verified: the image comes straight from the device driver.
 */
export function decodePng(png: Buffer): RgbaImage {
  if (png.length < SIGNATURE.length || !png.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    throw new Error('Not a PNG image');
  }
  let header: PngHeader | undefined;
  const compressed: Buffer[] = [];
  let offset = SIGNATURE.length;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (body.length < length) {
      throw new Error('Truncated PNG image');
    }
    if (type === 'IHDR') {
      header = readHeader(body);
    } else if (type === 'IDAT') {
      compressed.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 8 + length + 4;
  }
  if (!header) {
    throw new Error('PNG image has no header');
  }
  const scanlineBytes = (header.width * header.channels + 1) * header.height;
  const scanlines = inflateSync(Buffer.concat(compressed), { maxOutputLength: scanlineBytes });
  return toRgba(header, unfilter(header, scanlines));
}

function readHeader(body: Buffer): PngHeader {
  if (body.length < 13) {
    throw new Error('Truncated PNG image');
  }
  const bitDepth = body[8];
  const colorType = body[9];
  const interlace = body[12];
  if (bitDepth !== 8 || (colorType !== COLOR_TYPE_RGB && colorType !== COLOR_TYPE_RGBA) || interlace !== 0) {
    throw new Error(`Unsupported PNG image (bit depth ${bitDepth}, color type ${colorType}, interlace ${interlace}); expected 8-bit RGB or RGBA, not interlaced`);
  }
  const width = body.readUInt32BE(0);
  const height = body.readUInt32BE(4);
  if (width === 0 || height === 0 || width * height > MAX_PIXELS) {
    throw new Error(`Unsupported PNG image size ${width}x${height}`);
  }
  return { width, height, channels: colorType === COLOR_TYPE_RGBA ? 4 : 3 };
}

// Undo the per-row PNG filters, returning the rows back to back without their filter bytes.
function unfilter(header: PngHeader, scanlines: Buffer): Buffer {
  const bpp = header.channels;
  const stride = header.width * bpp;
  if (scanlines.length < (stride + 1) * header.height) {
    throw new Error('Truncated PNG image');
  }
  const pixels = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y++) {
    const filter = scanlines[y * (stride + 1)];
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? pixels[row + x - bpp] : 0;
      const up = y > 0 ? pixels[row + x - stride] : 0;
      const upLeft = x >= bpp && y > 0 ? pixels[row + x - stride - bpp] : 0;
      pixels[row + x] = (scanlines[source + x] + predictor(filter, left, up, upLeft)) & 0xff;
    }
  }
  return pixels;
}

function predictor(filter: number, left: number, up: number, upLeft: number): number {
  switch (filter) {
    case 0: return 0;
    case 1: return left;
    case 2: return up;
    case 3: return (left + up) >> 1;
    case 4: return paeth(left, up, upLeft);
    default: throw new Error(`Unsupported PNG filter ${filter}`);
  }
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceUp = Math.abs(estimate - up);
  const distanceUpLeft = Math.abs(estimate - upLeft);
  if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) {
    return left;
  }
  return distanceUp <= distanceUpLeft ? up : upLeft;
}

function toRgba(header: PngHeader, pixels: Buffer): RgbaImage {
  const { width, height, channels } = header;
  if (channels === RGBA_CHANNELS) {
    return { width, height, data: pixels };
  }
  const data = Buffer.alloc(width * height * RGBA_CHANNELS, 0xff);
  for (let from = 0, to = 0; from < pixels.length; from += channels, to += RGBA_CHANNELS) {
    data[to] = pixels[from];
    data[to + 1] = pixels[from + 1];
    data[to + 2] = pixels[from + 2];
  }
  return { width, height, data };
}

/** Encode as an 8-bit RGBA PNG. The same pixels always give the same bytes. */
export function encodePng(image: RgbaImage): Buffer {
  const stride = image.width * RGBA_CHANNELS;
  const scanlines = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) {
    // filter byte stays 0 (none)
    image.data.copy(scanlines, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = COLOR_TYPE_RGBA;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, body: Buffer): Buffer {
  const typeAndBody = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndBody));
  return Buffer.concat([length, typeAndBody, checksum]);
}
