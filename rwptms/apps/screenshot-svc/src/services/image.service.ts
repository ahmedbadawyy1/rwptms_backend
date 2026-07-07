import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import sharp from 'sharp';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];
const JPEG_SIG = [0xff, 0xd8, 0xff];

@Injectable()
export class ImageService {
  /**
   * Validate magic bytes: PNG or JPEG.
   * Throws if invalid.
   */
  validateMagicBytes(buffer: Buffer): void {
    if (!buffer || buffer.length < 4) {
      throw new RpcException({ code: 'INVALID_FILE_TYPE', message: 'File is too small or empty' });
    }
    const ok =
      (buffer[0] === PNG_SIG[0] &&
        buffer[1] === PNG_SIG[1] &&
        buffer[2] === PNG_SIG[2] &&
        buffer[3] === PNG_SIG[3]) ||
      (buffer[0] === JPEG_SIG[0] &&
        buffer[1] === JPEG_SIG[1] &&
        buffer[2] === JPEG_SIG[2]);
    if (!ok) {
      throw new RpcException({ code: 'INVALID_FILE_TYPE', message: 'Only PNG and JPEG files are accepted' });
    }
  }

  /**
   * Compress image to WebP.
   */
  async compressToWebP(buffer: Buffer, quality = 75): Promise<Buffer> {
    return sharp(buffer).webp({ quality }).toBuffer();
  }

  /**
   * Generate 320x180 thumbnail WebP.
   */
  async generateThumbnail(buffer: Buffer, quality = 50): Promise<Buffer> {
    return sharp(buffer)
      .resize(320, 180, { fit: 'cover' })
      .webp({ quality })
      .toBuffer();
  }
}
