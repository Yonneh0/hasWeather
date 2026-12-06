// ===== RADAR IMAGE PROCESSING =====
//
// WMS tiles come back as 512×512 palettised PNGs with hard, blocky edges:
// each reflectivity bin is a flat colour region, and the "pixels" are visible
// wherever two bins meet. Stretching those to a fullscreen background makes
// the stair-stepping obvious.
//
// The fix is a joint (range-and-space) bilateral filter, which averages a
// pixel with neighbours *only if their colour is close enough*, so it removes
// the blocky quantisation and sensor speckle while preserving the edges that
// actually mean something (a rain core's boundary stays sharp).
//
// Order matters, and it is the reason this module runs before motion
// estimation: the speckle that a bilateral filter removes is exactly the noise
// that would otherwise corrupt the optical-flow solver. Smooth first, then
// measure motion on the smoothed field.
//
// Everything numerical here is DOM-free and exported for the Node harnesses in
// .tmp-radar/; only createFrame() touches the page.

(function (global) {
  'use strict';

  // Bilateral defaults, tuned against real CONUS tiles (see .tmp-radar).
  // Chosen from a sweep of window size × range σ: this pair cuts high-frequency
  // energy by ~75% while keeping ~85% of the original edge structure, which is
  // the balance that reads as "smooth" once the tile is upscaled to full screen.
  const DEFAULTS = {
    sigmaSpatial: 0.9,  // px — how sharply the window favours the centre pixel
    sigmaRange: 110,    // colour distance (0-255 units) — wide enough to bridge
                        // quantisation steps, narrow enough to hold real edges
    radius: 2,          // filter half-width (2 ⇒ 5×5)
    passes: 2,          // two gentle passes beat one strong one at this size
  };

  // Fully-opaque fallback: key out the WMS background so the layer stays
  // transparent. Only used when a response arrives without real alpha
  // (TRANSPARENT=TRUE is requested, but a proxy or CDN can strip it).
  const WHITE_KEY = { lo: 232, hi: 250, chroma: 16 };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // ----- background keying -----------------------------------------------
  /**
   * Soft-key near-white pixels to transparent and un-blend their colour, so
   * the tile can sit over any map. Pixels that are white *and* desaturated
   * are background; anything with real chroma is kept, which is what stops
   * pale-but-genuine echo from being punched out (the old implementation
   * hard-keyed on exact white and ate light rain).
   */
  function keyWhiteBackground(data) {
    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) { hasAlpha = true; break; }
    }
    if (hasAlpha) return false;

    const { lo, hi, chroma } = WHITE_KEY;
    const span = hi - lo;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (mx - mn > chroma) continue;           // colourful ⇒ keep opaque
      if (mn >= hi) {                            // pure background
        data[i] = data[i + 1] = data[i + 2] = 0;
        data[i + 3] = 0;
        continue;
      }
      if (mn <= lo) continue;                    // solid echo ⇒ keep
      // Partially keyed: estimate coverage from whiteness and un-premultiply.
      const a = (hi - mn) / span;
      const inv = 1 / a;
      data[i] = clamp((r - (1 - a) * 255) * inv, 0, 255);
      data[i + 1] = clamp((g - (1 - a) * 255) * inv, 0, 255);
      data[i + 2] = clamp((b - (1 - a) * 255) * inv, 0, 255);
      data[i + 3] = a * 255;
    }
    return true;
  }

  // ----- joint bilateral smoothing ---------------------------------------
  /**
   * Edge-preserving despeckle. Weights combine a spatial Gaussian with a
   * range weight on colour distance; the rational falloff (1/(1+d²/σ²))
   * avoids Math.exp in the inner loop, which is where the time goes.
   */
  function smoothRGBA(data, w, h, options) {
    const opts = Object.assign({}, DEFAULTS, options || {});
    const radius = Math.max(0, Math.min(3, opts.radius | 0));
    if (radius === 0 || opts.passes <= 0) return data;

    const size = 2 * radius + 1;
    const spatial = new Float32Array(size * size);
    const sig2 = 2 * opts.sigmaSpatial * opts.sigmaSpatial;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        spatial[(dy + radius) * size + (dx + radius)] = Math.exp(-(dx * dx + dy * dy) / sig2);
      }
    }

    // Rational range falloff: 1/(1 + d²/(2σ²)), folded to avoid a division.
    const rangeScale = 1 / (2 * opts.sigmaRange * opts.sigmaRange);
    const passes = Math.max(1, opts.passes | 0);

    let current = data;
    for (let pass = 0; pass < passes; pass++) {
      const next = new Uint8ClampedArray(data.length);
      for (let y = 0; y < h; y++) {
        const y0 = clamp(y - radius, 0, h - 1);
        const y1 = clamp(y + radius, 0, h - 1);
        for (let x = 0; x < w; x++) {
          const x0 = clamp(x - radius, 0, w - 1);
          const x1 = clamp(x + radius, 0, w - 1);

          const ci = (y * w + x) * 4;
          const cr = current[ci], cg = current[ci + 1], cb = current[ci + 2], ca = current[ci + 3];

          let r = 0, g = 0, b = 0, a = 0, wsum = 0;
          for (let yy = y0; yy <= y1; yy++) {
            const rowBase = yy * w;
            for (let xx = x0; xx <= x1; xx++) {
              const i = (rowBase + xx) * 4;
              const dr = current[i] - cr;
              const dg = current[i + 1] - cg;
              const db = current[i + 2] - cb;
              const da = current[i + 3] - ca;
              const d2 = dr * dr + dg * dg + db * db + da * da;
              // y0/x0 already include the radius offset, so the tap index is
              // just the neighbour's distance from the window origin.
              const gw = spatial[(yy - y0) * size + (xx - x0)]
                       / (1 + d2 * rangeScale);
              r += current[i] * gw;
              g += current[i + 1] * gw;
              b += current[i + 2] * gw;
              a += current[i + 3] * gw;
              wsum += gw;
            }
          }

          const di = (y * w + x) * 4;
          if (wsum > 1e-6) {
            const inv = 1 / wsum;
            next[di] = r * inv;
            next[di + 1] = g * inv;
            next[di + 2] = b * inv;
            next[di + 3] = a * inv;
          } else {
            next[di] = cr; next[di + 1] = cg; next[di + 2] = cb; next[di + 3] = ca;
          }
        }
      }
      current = next;
    }
    return current;
  }

  /** Key + smooth in one go. Returns a new buffer; the input is untouched. */
  function processPixels(data, w, h, options) {
    const out = new Uint8ClampedArray(data);
    keyWhiteBackground(out);
    const smoothed = smoothRGBA(out, w, h, options);
    // smoothRGBA may hand back the original array when passes === 0.
    return smoothed === out ? out : smoothed;
  }

  // ----- DOM side ---------------------------------------------------------
  function loadImage(source) {
    return new Promise((resolve, reject) => {
      if (typeof source === 'string') {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('radar image failed to decode'));
        img.src = source;
        return;
      }
      if (source && typeof source.width === 'number' && source.naturalWidth !== undefined) {
        resolve(source);
        return;
      }
      reject(new Error('unsupported radar image source'));
    });
  }

  /**
   * Decode → key → smooth, returning the processed ImageData. The caller owns
   * painting it (the player puts it straight onto its canvas and keeps the
   * pixels for warping, so a second canvas here would only cost memory).
   */
  async function createFrame(source, options) {
    const img = await loadImage(source);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error('radar image has no dimensions');

    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const sctx = scratch.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(img, 0, 0);

    const imageData = sctx.getImageData(0, 0, w, h);
    imageData.data.set(processPixels(imageData.data, w, h, options));
    return { imageData, width: w, height: h };
  }

  const RadarImage = {
    DEFAULTS,
    WHITE_KEY,
    keyWhiteBackground,
    smoothRGBA,
    processPixels,
    createFrame,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = RadarImage;
  global.RadarImage = RadarImage;
})(typeof window !== 'undefined' ? window : globalThis);