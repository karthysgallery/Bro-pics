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

