export interface DetectedColorMarker {
  index: number; // 1, 2, 3...
  x: number; // pixel x on processed canvas
  y: number; // pixel y on processed canvas
  normX: number; // 0..1
  normY: number; // 0..1
  pixelCount: number;
  colorDesc: string;
  lineOrientationDesc: string; // e.g. "на ГОРИЗОНТАЛЬНОМ ребре (~0°)" or "на НАКЛОННОМ/КОСОМ ребре (~42°)"
}

/**
 * Deterministically detects small colored highlight dots (pink, red, magenta, orange, green, dark-blue)
 * on stereometry drawings while ignoring large shaded face fills (like light-blue/cyan faces),
 * black wireframe lines/dots, and white/gray paper backgrounds!
 *
 * If 2 to 6 distinct small colored dots are found, draws high-contrast numbered callouts
 * `[#1]`, `[#2]`, `[#3]` pointing to each dot on a copy of the canvas so the Vision LLM
 * identifies the exact vertices/edges with near-100% accuracy!
 */
export function detectAndAnnotateColoredDots(sourceCanvas: HTMLCanvasElement): {
  markers: DetectedColorMarker[];
  annotatedCanvas: HTMLCanvasElement;
} {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx || w < 20 || h < 20) {
    return { markers: [], annotatedCanvas: sourceCanvas };
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Step 1: Estimate dominant background/fill colors so we never mistake a colored polyhedron face
  // (like a large cyan cube face) for a small point marker!
  // Quantize RGB into 16x16x16 bins and count frequency across the whole image.
  const binCounts = new Uint32Array(4096);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] >> 4;
    const g = data[i + 1] >> 4;
    const b = data[i + 2] >> 4;
    binCounts[(r << 8) | (g << 4) | b]++;
  }

  const totalPixels = w * h;
  // Any color bin covering > 0.8% of the entire image is a background or face fill, NOT a small dot!
  const largeRegionThreshold = Math.max(250, Math.floor(totalPixels * 0.008));

  const isFrequentFillColor = (r: number, g: number, b: number): boolean => {
    const br = r >> 4;
    const bg = g >> 4;
    const bb = b >> 4;
    // Check 3x3x3 neighborhood of bins to handle anti-aliased edges of face fills
    let sum = 0;
    for (let dr = -1; dr <= 1; dr++) {
      const nr = br + dr;
      if (nr < 0 || nr > 15) continue;
      for (let dg = -1; dg <= 1; dg++) {
        const ng = bg + dg;
        if (ng < 0 || ng > 15) continue;
        for (let db = -1; db <= 1; db++) {
          const nb = bb + db;
          if (nb < 0 || nb > 15) continue;
          sum += binCounts[(nr << 8) | (ng << 4) | nb];
        }
      }
    }
    return sum > largeRegionThreshold;
  };

  // Step 2: Find saturated pixels that do NOT belong to large fills/backgrounds
  interface RawCluster {
    sumX: number;
    sumY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    count: number;
    sumR: number;
    sumG: number;
    sumB: number;
  }

  const clusters: RawCluster[] = [];
  const mergeRadius = Math.max(12, Math.round(Math.min(w, h) * 0.045));

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const o = (y * w + x) * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;

      // Must be distinctly chromatic (not black, gray, or white)
      if (maxC < 95 || chroma < 55) continue;
      const sat = chroma / maxC;
      if (sat < 0.28) continue;

      // Ignore large background/face fill colors (e.g. cyan face fill)
      if (isFrequentFillColor(r, g, b)) continue;

      // Cluster nearby pixels
      let matched: RawCluster | null = null;
      for (const c of clusters) {
        const cx = c.sumX / c.count;
        const cy = c.sumY / c.count;
        if (Math.hypot(cx - x, cy - y) <= mergeRadius) {
          matched = c;
          break;
        }
      }

      if (matched) {
        matched.sumX += x;
        matched.sumY += y;
        matched.minX = Math.min(matched.minX, x);
        matched.maxX = Math.max(matched.maxX, x);
        matched.minY = Math.min(matched.minY, y);
        matched.maxY = Math.max(matched.maxY, y);
        matched.count++;
        matched.sumR += r;
        matched.sumG += g;
        matched.sumB += b;
      } else {
        clusters.push({
          sumX: x,
          sumY: y,
          minX: x,
          maxX: x,
          minY: y,
          maxY: y,
          count: 1,
          sumR: r,
          sumG: g,
          sumB: b,
        });
      }
    }
  }

  // Step 3: Filter clusters to keep only compact circular/dot-like markers!
  const minDotPixels = Math.max(6, Math.round(totalPixels * 0.00003));
  const maxDotPixels = Math.max(900, Math.round(totalPixels * 0.006));
  const maxDotSpan = Math.max(36, Math.round(Math.min(w, h) * 0.09));

  const validDots = clusters.filter((c) => {
    if (c.count < minDotPixels || c.count > maxDotPixels) return false;
    const spanX = c.maxX - c.minX + 1;
    const spanY = c.maxY - c.minY + 1;
    if (spanX > maxDotSpan || spanY > maxDotSpan) return false;
    // Aspect ratio check: a dot is roughly compact (not a long colored line)
    const ratio = Math.max(spanX, spanY) / Math.max(1, Math.min(spanX, spanY));
    return ratio <= 2.6;
  });

  // Sort top-to-bottom, left-to-right for deterministic #1, #2, #3 numbering
  validDots.sort((a, b) => {
    const ay = a.sumY / a.count;
    const by = b.sumY / b.count;
    if (Math.abs(ay - by) > 20) return ay - by;
    return a.sumX / a.count - b.sumX / b.count;
  });

  // Only annotate if we found a plausible set of section markers (between 2 and 6)
  if (validDots.length < 2 || validDots.length > 6) {
    return { markers: [], annotatedCanvas: sourceCanvas };
  }

  const describeColor = (r: number, g: number, b: number): string => {
    if (r > 170 && b > 110 && g < 160) return 'розовый/малиновый';
    if (r > 170 && g < 100 && b < 100) return 'красный';
    if (r > 180 && g > 90 && b < 80) return 'оранжевый';
    if (g > 140 && r < 120) return 'зелёный';
    if (b > 150 && r < 110) return 'синий';
    return 'цветной';
  };

  // Helper: inspect dark wireframe pixels around (cx, cy) (radius 6..26px) to determine
  // whether the black polyhedron edge passing through this dot is HORIZONTAL (~0°), VERTICAL (~90°), or SLANTED/OBLIQUE (~25°..65°)!
  const detectLocalEdgeOrientation = (cx: number, cy: number): string => {
    let bestAngleDeg = -1;
    let bestScore = 0;

    // Test candidate directions from 0° to 175° every 5°: count dark pixels along the line through (cx, cy) on BOTH sides!
    for (let deg = 0; deg < 180; deg += 5) {
      const rad = (deg * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      let posHits = 0;
      let negHits = 0;

      for (let r = 6; r <= 26; r++) {
        for (const sign of [1, -1]) {
          const px = Math.round(cx + sign * dx * r);
          const py = Math.round(cy + sign * dy * r);
          if (px < 1 || px >= w - 1 || py < 1 || py >= h - 1) continue;
          // Check 3x3 tiny patch for 1px thin black line
          let darkFound = false;
          for (let oy = -1; oy <= 1 && !darkFound; oy++) {
            for (let ox = -1; ox <= 1 && !darkFound; ox++) {
              const idx4 = ((py + oy) * w + (px + ox)) * 4;
              const pr = data[idx4];
              const pg = data[idx4 + 1];
              const pb = data[idx4 + 2];
              // Dark wireframe pixel (low luminance, low saturation)
              if (pr < 115 && pg < 115 && pb < 115) {
                darkFound = true;
              }
            }
          }
          if (darkFound) {
            if (sign > 0) posHits++;
            else negHits++;
          }
        }
      }
      // Must continue on both sides of an interior edge point (or strongly on one side for a vertex)
      const total = posHits + negHits + Math.min(posHits, negHits);
      if (total > bestScore) {
        bestScore = total;
        bestAngleDeg = deg;
      }
    }

    if (bestScore < 10 || bestAngleDeg < 0) {
      return 'уточните ребро по подписям вершин';
    }
    if (bestAngleDeg <= 14 || bestAngleDeg >= 166) {
      return 'лежит строго на ГОРИЗОНТАЛЬНОМ ребре (0°, например A1B1, D1C1, AB или DC)';
    }
    if (bestAngleDeg >= 76 && bestAngleDeg <= 104) {
      return 'лежит строго на ВЕРТИКАЛЬНОМ боковом ребре (90°, например AA1, BB1, CC1 или DD1)';
    }
    return 'лежит на НАКЛОННОМ (косом) ребре, уходящем вглубь/вверх под углом (например A1D1, B1C1, AD, BC или ребро пирамиды)';
  };

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  outCtx.drawImage(sourceCanvas, 0, 0);

  const markers: DetectedColorMarker[] = validDots.map((c, idx) => {
    const cx = c.sumX / c.count;
    const cy = c.sumY / c.count;
    const avgR = Math.round(c.sumR / c.count);
    const avgG = Math.round(c.sumG / c.count);
    const avgB = Math.round(c.sumB / c.count);
    const num = idx + 1;
    const lineOrientationDesc = detectLocalEdgeOrientation(cx, cy);

    // Draw a crisp highlight ring around the dot WITHOUT covering the nearby letter label!
    const ringRadius = Math.max(13, Math.round(Math.min(w, h) * 0.038));
    outCtx.save();
    outCtx.strokeStyle = '#ff0055';
    outCtx.lineWidth = 2.5;
    outCtx.beginPath();
    outCtx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    outCtx.stroke();

    // Place small callout tag [#1] slightly offset toward image center or side so we don't cover outer vertex letters
    const offsetX = cx < w * 0.5 ? -ringRadius - 26 : ringRadius + 6;
    const tagX = Math.max(4, Math.min(w - 34, cx + offsetX));
    const tagY = Math.max(14, Math.min(h - 8, cy - 6));

    outCtx.fillStyle = '#fffbeb';
    outCtx.strokeStyle = '#d97706';
    outCtx.lineWidth = 1.8;
    outCtx.beginPath();
    outCtx.roundRect(tagX, tagY - 12, 28, 18, 4);
    outCtx.fill();
    outCtx.stroke();

    outCtx.fillStyle = '#92400e';
    outCtx.font = 'bold 12px sans-serif';
    outCtx.textAlign = 'center';
    outCtx.textBaseline = 'middle';
    outCtx.fillText(`#${num}`, tagX + 14, tagY - 3);
    outCtx.restore();

    return {
      index: num,
      x: Math.round(cx),
      y: Math.round(cy),
      normX: +(cx / w).toFixed(3),
      normY: +(cy / h).toFixed(3),
      pixelCount: c.count,
      colorDesc: describeColor(avgR, avgG, avgB),
      lineOrientationDesc,
    };
  });

  return { markers, annotatedCanvas: outCanvas };
}
