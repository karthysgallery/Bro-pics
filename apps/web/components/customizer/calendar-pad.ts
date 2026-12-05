/** Lays the calendar pad picture over the design at its place (fractions of the design). */
export async function withPad(designUrl: string, pad: { src: string; box: { x: number; y: number; w: number; h: number } }): Promise<string> {
  const load = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  try {
    const [design, padImg] = await Promise.all([load(designUrl), load(pad.src)]);
    const canvas = document.createElement('canvas');
    canvas.width = design.naturalWidth;
    canvas.height = design.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return designUrl;
    ctx.drawImage(design, 0, 0);
    ctx.drawImage(padImg, pad.box.x * canvas.width, pad.box.y * canvas.height, pad.box.w * canvas.width, pad.box.h * canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return designUrl; // the pad picture could not load: show the design as it is
  }
}


/**
 * An example picture cropped to fill the design's shape (centre crop), for showing the calendar on a single-photo
 * frame before the customer adds their photo. Null if the picture cannot be loaded.
 */
export async function coverPicture(src: string, aspect: number, maxSide = 1000): Promise<string | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = src;
    });
    const w = aspect >= 1 ? maxSide : Math.round(maxSide * aspect);
    const h = aspect >= 1 ? Math.round(maxSide / aspect) : maxSide;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx || !img.naturalWidth || !img.naturalHeight) return null;
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}
