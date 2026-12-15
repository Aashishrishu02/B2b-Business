export const MAX_STUDIO_IMAGE_BYTES = 5 * 1024 * 1024;

export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageInspectionResult {
  ok: boolean;
  sizeBytes: number;
  normalizedMime?: SupportedImageMime;
  oversized?: boolean;
  detectedOther?: string;
  error?: string;
}

export async function inspectImageFile(file: File): Promise<ImageInspectionResult> {
  if (!file || file.size === 0) {
    return {
      ok: false,
      sizeBytes: 0,
      error: 'Selected file is empty. Choose a valid JPG, JPEG, PNG, or WebP image.',
    };
  }

  const headerBuf = await file.slice(0, 32).arrayBuffer();
  const b = new Uint8Array(headerBuf);
  const ascii = Array.from(b, (c) => (c >= 32 && c <= 126 ? String.fromCharCode(c) : ' ')).join('');

  let detectedMime: SupportedImageMime | undefined;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    detectedMime = 'image/jpeg';
  } else if (
    b.length >= 8 &&
    b[0] === 137 &&
    b[1] === 80 &&
    b[2] === 78 &&
    b[3] === 71 &&
    b[4] === 13 &&
    b[5] === 10 &&
    b[6] === 26 &&
    b[7] === 10
  ) {
    detectedMime = 'image/png';
  } else if (
    b.length >= 12 &&
    ascii.slice(0, 4) === 'RIFF' &&
    ascii.slice(8, 12) === 'WEBP'
  ) {
    detectedMime = 'image/webp';
  }

  if (!detectedMime) {
    if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) {
      return {
        ok: false,
        sizeBytes: file.size,
        detectedOther: 'GIF',
        error: 'GIF files are not supported. Export or convert to JPG, PNG, or WebP.',
      };
    }
    if (ascii.slice(4, 8) === 'ftyp') {
      const brand = ascii.slice(8, 12).toLowerCase();
      const fmt = brand.includes('avif') ? 'AVIF' : 'HEIC';
      return {
        ok: false,
        sizeBytes: file.size,
        detectedOther: fmt,
        error: `${fmt} image format detected inside file. Convert to JPG, PNG, or WebP before uploading.`,
      };
    }
    if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) {
      return {
        ok: false,
        sizeBytes: file.size,
        detectedOther: 'BMP',
        error: 'BMP images are not supported. Export as JPG, PNG, or WebP.',
      };
    }
    if (ascii.trimStart().toLowerCase().startsWith('<svg')) {
      return {
        ok: false,
        sizeBytes: file.size,
        detectedOther: 'SVG',
        error: 'SVG files are not supported. Export as PNG, JPG, or WebP.',
      };
    }
    return {
      ok: false,
      sizeBytes: file.size,
      error:
        'Unrecognized image format. Choose a genuine JPG, JPEG, PNG, or WebP image (up to 5 MB).',
    };
  }

  if (file.size > MAX_STUDIO_IMAGE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      sizeBytes: file.size,
      normalizedMime: detectedMime,
      oversized: true,
      error: `Image is ${mb} MB (5 MB limit). Click Optimize & Retry or enable auto-optimize.`,
    };
  }

  return {
    ok: true,
    sizeBytes: file.size,
    normalizedMime: detectedMime,
  };
}

export async function compressImageToLimit(
  file: File,
  preferredMime: SupportedImageMime = 'image/jpeg',
  maxBytes = MAX_STUDIO_IMAGE_BYTES,
): Promise<File> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image for optimization'));
      el.src = objectUrl;
    });

    const maxDim = 2048;
    const baseScale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const scales = [baseScale, baseScale * 0.8, baseScale * 0.65];
    const targetMime: SupportedImageMime =
      preferredMime === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const qualities = [0.9, 0.82, 0.72, 0.6];

    for (const scale of scales) {
      const width = Math.max(64, Math.round((img.naturalWidth || 1080) * scale));
      const height = Math.max(64, Math.round((img.naturalHeight || 1080) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, width, height);

      for (const quality of qualities) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, targetMime, quality),
        );
        if (blob && blob.size <= maxBytes) {
          const ext = targetMime === 'image/webp' ? '.webp' : '.jpg';
          const cleanName = file.name.replace(/\.[^.]+$/, '') + ext;
          return new File([blob], cleanName, { type: targetMime });
        }
      }
    }
    throw new Error('Could not optimize image below 5 MB without excessive loss.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
