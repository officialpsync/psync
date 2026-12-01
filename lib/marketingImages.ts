export const marketingImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const marketingImageMaxBytes = 10 * 1024 * 1024;

export function marketingImageError(type: string, size: number): string | null {
  if (!marketingImageTypes.includes(type)) return "Choose a JPG, PNG, WebP, or GIF image.";
  if (!Number.isSafeInteger(size) || size <= 0 || size > marketingImageMaxBytes) return "Choose a non-empty image of 10 MB or less.";
  return null;
}
