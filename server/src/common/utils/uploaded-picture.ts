import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

/** A 10 MB PNG of 40 million pixels still decodes to about 160 MB; anything larger is refused. */
export const UPLOADED_PICTURE_MAX_INPUT_PIXELS = 40_000_000;
const DECODABLE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);

/**
 * Re-encodes an uploaded picture as WebP: format read by sharp (SVG and anything it cannot decode
 * are refused), orientation applied, metadata dropped, longest side capped without enlarging.
 */
export async function encodeUploadedPicture(bytes: Buffer, options: { maxEdge: number; quality: number }): Promise<Buffer> {
  let format: string | undefined;
  try {
    format = (await sharp(bytes, { limitInputPixels: UPLOADED_PICTURE_MAX_INPUT_PIXELS }).metadata()).format;
  } catch {
    throw new BadRequestException('Invalid image file');
  }
  if (!format || !DECODABLE_FORMATS.has(format)) throw new BadRequestException('Unsupported image format');

  try {
    return await sharp(bytes, { limitInputPixels: UPLOADED_PICTURE_MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: options.maxEdge, height: options.maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: options.quality })
      .toBuffer();
  } catch {
    throw new BadRequestException('Invalid image file');
  }
}
