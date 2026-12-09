import { test, expect } from '@playwright/test';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng, encodePng } from './png.js';

const COLOR_TYPE_RGB = 2;
const COLOR_TYPE_RGBA = 6;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const COLOR_TYPE_PALETTE = 3;

function chunk(type: string, body: Buffer): Buffer {
  const typeAndBody = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndBody));
  return Buffer.concat([length, typeAndBody, checksum]);
}

function headerChunk(width: number, height: number, colorType: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  return chunk('IHDR', header);
}

// A PNG whose rows are given as they are stored: a filter byte, then the filtered bytes.
function pngWithStoredRows(width: number, colorType: number, rows: number[][]): Buffer {
  return pngClaimingSize(width, rows.length, colorType, [deflateSync(Buffer.from(rows.flat()))]);
}

// A PNG whose header says one thing and whose compressed data, in one or more parts, may say another.
function pngClaimingSize(width: number, height: number, colorType: number, compressedParts: Buffer[]): Buffer {
  return Buffer.concat([
    SIGNATURE,
    headerChunk(width, height, colorType),
    ...compressedParts.map((part) => chunk('IDAT', part)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function pixelsOf(png: Buffer): number[][] {
  const image = decodePng(png);
  const pixels: number[][] = [];
  for (let i = 0; i < image.data.length; i += 4) {
    pixels.push([...image.data.subarray(i, i + 4)]);
  }
  return pixels;
}

test.describe('png', () => {
  test('an encoded image decodes to the same pixels', () => {
    const data = Buffer.from([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 10, 20, 30, 40,
    ]);

    const decoded = decodePng(encodePng({ width: 2, height: 2, data }));

    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.data.equals(data)).toBe(true);
  });

  test('the same pixels always encode to the same bytes', () => {
    const image = { width: 1, height: 1, data: Buffer.from([1, 2, 3, 255]) };

    expect(encodePng(image).equals(encodePng(image))).toBe(true);
  });

  test('decodes an RGB image stored with every row filter, as opaque pixels', () => {
    const FILTER_SUB = 1;
    const FILTER_UP = 2;
    const FILTER_AVERAGE = 3;
    const FILTER_PAETH = 4;
    const png = pngWithStoredRows(2, COLOR_TYPE_RGB, [
      [FILTER_SUB, 10, 20, 30, 5, 5, 5],
      [FILTER_UP, 1, 1, 1, 2, 2, 2],
      [FILTER_AVERAGE, 0, 0, 0, 4, 4, 4],
      [FILTER_PAETH, 1, 1, 1, 1, 1, 1],
    ]);

    expect(pixelsOf(png)).toEqual([
      [10, 20, 30, 255], [15, 25, 35, 255],
      [11, 21, 31, 255], [17, 27, 37, 255],
      [5, 10, 15, 255], [15, 22, 30, 255],
      [6, 11, 16, 255], [16, 23, 31, 255],
    ]);
  });

  test('refuses a PNG format it cannot decode, naming the format', () => {
    const palettePng = pngWithStoredRows(1, COLOR_TYPE_PALETTE, [[0, 0]]);

    expect(() => decodePng(palettePng)).toThrow('Unsupported PNG image (bit depth 8, color type 3, interlace 0)');
  });

  test('decodes an RGBA image whose rows are filtered', () => {
    const FILTER_SUB = 1;
    const png = pngWithStoredRows(2, COLOR_TYPE_RGBA, [[FILTER_SUB, 10, 20, 30, 40, 1, 1, 1, 1]]);

    expect(pixelsOf(png)).toEqual([[10, 20, 30, 40], [11, 21, 31, 41]]);
  });

  test('decodes an image whose data is split over several chunks', () => {
    const compressed = deflateSync(Buffer.from([0, 1, 2, 3, 0, 4, 5, 6]));
    const png = pngClaimingSize(1, 2, COLOR_TYPE_RGB, [compressed.subarray(0, 5), compressed.subarray(5)]);

    expect(pixelsOf(png)).toEqual([[1, 2, 3, 255], [4, 5, 6, 255]]);
  });

  test('refuses an image with less data than its size needs', () => {
    const oneRowOfTwo = deflateSync(Buffer.from([0, 1, 2, 3]));

    expect(() => decodePng(pngClaimingSize(1, 2, COLOR_TYPE_RGB, [oneRowOfTwo]))).toThrow('Truncated PNG image');
  });

  test('refuses an image that is cut off in the middle of a chunk', () => {
    const png = encodePng({ width: 1, height: 1, data: Buffer.from([1, 2, 3, 255]) });

    expect(() => decodePng(png.subarray(0, 46))).toThrow('Truncated PNG image');
  });

  test('refuses an image with more data than its size allows, without inflating all of it', () => {
    const muchMoreThanOnePixel = deflateSync(Buffer.alloc(1_000_000));

    expect(() => decodePng(pngClaimingSize(1, 1, COLOR_TYPE_RGB, [muchMoreThanOnePixel]))).toThrow();
  });

  test('refuses an empty or absurdly large image size', () => {
    expect(() => decodePng(pngClaimingSize(0, 1, COLOR_TYPE_RGB, []))).toThrow('Unsupported PNG image size 0x1');
    expect(() => decodePng(pngClaimingSize(100_000, 100_000, COLOR_TYPE_RGB, []))).toThrow('Unsupported PNG image size 100000x100000');
  });

  test('refuses a row filter that does not exist', () => {
    const png = pngWithStoredRows(1, COLOR_TYPE_RGB, [[9, 1, 2, 3]]);

    expect(() => decodePng(png)).toThrow('Unsupported PNG filter 9');
  });

  test('refuses an image without a header', () => {
    const png = Buffer.concat([SIGNATURE, chunk('IEND', Buffer.alloc(0))]);

    expect(() => decodePng(png)).toThrow('PNG image has no header');
  });

  test('refuses data that is not a PNG', () => {
    expect(() => decodePng(Buffer.from('not an image'))).toThrow('Not a PNG image');
  });
});
