'use strict';

/* -------------------------------------------------------------------------
   I love you - ascii heart
   A JavaScript/WebGL2 port of heart_ascii.py.

   Everything is generative: the heart is a distance field, the characters are
   a glyph atlas, the words light up letter by letter. No images, no fonts to
   download, nothing to build.
   ---------------------------------------------------------------------- */
(function () {
  // ------------------------------------------------------------------ grid
  const CW = 6, CH = 11, C = 120, R = 64;
  const W = C * CW, H = R * CH, NC = R * C;
  const DUR = 23.8;

  const CX = 360, CY = 392, SC = 246;
  const TF0 = 2.1, TF1 = 6.3, WF = 0.34;
  const T_HOLD = 1.5, T_DISS = 0.9, T_CENTER = 9.4;
  const TYPE_DT = 0.05;
  const CW2 = 2 * CW, CH2 = 2 * CH;

  const MONO = 'Consolas, "DejaVu Sans Mono", "Courier New", monospace';
  const SANS = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sst = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const sst5 = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (6 * x - 15) + 10); };
  const fract = (x) => x - Math.floor(x);

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) * 2.3283064365386963e-10;
    };
  }

  // ------------------------------------------------------- distance transform
  function edt1d(f, n, out) {
    const INF = 1e20;
    const v = new Int32Array(n), z = new Float64Array(n + 1);
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      out[q] = (q - p) * (q - p) + f[p];
    }
  }

  function distanceTransform(seeds, w, h) {
    const INF = 1e20;
    const g = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = seeds[i] ? 0 : INF;
    const m = Math.max(w, h);
    const buf = new Float64Array(m), out = new Float64Array(m);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) buf[y] = g[y * w + x];
      edt1d(buf, h, out);
      for (let y = 0; y < h; y++) g[y * w + x] = out[y];
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) buf[x] = g[y * w + x];
      edt1d(buf, w, out);
      for (let x = 0; x < w; x++) g[y * w + x] = out[x];
    }
    return g;
  }

  function gaussBlur(src, w, h, sigma) {
    const r = Math.max(1, Math.ceil(sigma * 3));
    const kern = new Float32Array(2 * r + 1);
    let sum = 0;
    for (let i = -r; i <= r; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      kern[i + r] = v;
      sum += v;
    }
    for (let i = 0; i < kern.length; i++) kern[i] /= sum;
    const t = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += src[y * w + clamp(x + i, 0, w - 1)] * kern[i + r];
        t[y * w + x] = s;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += t[clamp(y + i, 0, h - 1) * w + x] * kern[i + r];
        o[y * w + x] = s;
      }
    }
    return o;
  }

  function crw(t, i) {
    const a = -0.5, t2 = t * t, t3 = t2 * t;
    if (i === 0) return a * t3 - 2 * a * t2 + a * t;
    if (i === 1) return (a + 2) * t3 - (a + 3) * t2 + 1;
    if (i === 2) return -(a + 2) * t3 + (2 * a + 3) * t2 - a * t;
    return -a * t3 + a * t2;
  }

  function bicubicNoise(h, w, gh, gw, rng) {
    const g = new Float32Array(gh * gw);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    const at = (x, y) => g[clamp(y, 0, gh - 1) * gw + clamp(x, 0, gw - 1)];
    const out = new Float32Array(h * w);
    for (let y = 0; y < h; y++) {
      const sy = ((y + 0.5) * gh) / h - 0.5;
      const y0 = Math.floor(sy), fy = sy - y0;
      const wy = [crw(fy, 0), crw(fy, 1), crw(fy, 2), crw(fy, 3)];
      for (let x = 0; x < w; x++) {
        const sx = ((x + 0.5) * gw) / w - 0.5;
        const x0 = Math.floor(sx), fx = sx - x0;
        const wx = [crw(fx, 0), crw(fx, 1), crw(fx, 2), crw(fx, 3)];
        let acc = 0;
        for (let j = 0; j < 4; j++) {
          let row = 0;
          for (let i = 0; i < 4; i++) row += at(x0 - 1 + i, y0 - 1 + j) * wx[i];
          acc += row * wy[j];
        }
        out[y * w + x] = clamp(acc, 0, 1);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------- scene
  const LANGS = ["T'estimo", 'Maite zaitut', 'Ek is lief vir jou', 'Seni seviyorum', 'Mahal kita',
    'Ich liebe dich', 'Te amo', "Je t'aime", 'Ti amo', 'Eg elska thig', 'Wo ai ni', 'Saranghae',
    'Ana behebak', 'Ami tomake bhalobashi', 'Dooset daram', 'As tave myliu', 'Mi amas vin', 'Te dua',
    'Eu te amo', 'Miluji te', 'Te iubesc', "S'agapo", 'Aloha au ia oe', 'Mikvarkhar', 'Kocham cie',
    'Es tevi milu', 'Jeg elsker deg', 'Ta gra agam duit', 'I love you', 'Ya tebya lyublyu'];

  function buildScene() {
    const rng = mulberry32(21);
    const uni = (a, b) => a + (b - a) * rng();
    const ri = (lo, hi) => lo + Math.floor(rng() * (hi - lo));

    // ---- heart field -----------------------------------------------------
    const inside = new Uint8Array(W * H), outside = new Uint8Array(W * H);
    const Xp = new Float32Array(W * H), Yp = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const Y = -(y - CY) / SC;
      for (let x = 0; x < W; x++) {
        const X = (x - CX) / SC, i = y * W + x;
        Xp[i] = X; Yp[i] = Y;
        const a = X * X + Y * Y - 1;
        const isIn = a * a * a - X * X * Y * Y * Y <= 0 ? 1 : 0;
        inside[i] = isIn;
        outside[i] = isIn ? 0 : 1;
      }
    }
    const dInSq = distanceTransform(outside, W, H);
    const dOutSq = distanceTransform(inside, W, H);
    const dIn = new Float32Array(W * H), signedD = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const a = inside[i] ? Math.sqrt(dInSq[i]) : 0;
      const b = inside[i] ? 0 : Math.sqrt(dOutSq[i]);
      dIn[i] = a;
      signedD[i] = a - b;
    }

    // smoothed distance -> height -> normals
    const qw = W >> 2, qh = H >> 2;
    const small = new Float32Array(qw * qh);
    for (let y = 0; y < qh; y++) {
      for (let x = 0; x < qw; x++) {
        let s = 0;
        for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) s += dIn[(y * 4 + dy) * W + x * 4 + dx];
        small[y * qw + x] = s / 16;
      }
    }
    const blurred = gaussBlur(small, qw, qh, 2.5);
    const dsm = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const sy = ((y + 0.5) * qh) / H - 0.5;
      const y0 = clamp(Math.floor(sy), 0, qh - 1), fy = sy - Math.floor(sy);
      const y1 = clamp(y0 + 1, 0, qh - 1);
      for (let x = 0; x < W; x++) {
        const sx = ((x + 0.5) * qw) / W - 0.5;
        const x0 = clamp(Math.floor(sx), 0, qw - 1), fx = sx - Math.floor(sx);
        const x1 = clamp(x0 + 1, 0, qw - 1);
        const a = blurred[y0 * qw + x0], b = blurred[y0 * qw + x1];
        const c = blurred[y1 * qw + x0], d = blurred[y1 * qw + x1];
        dsm[y * W + x] = (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
      }
    }
    const Z = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) Z[i] = 90 * Math.sqrt(clamp(dsm[i] / 100, 0, 1));
    const gzy = new Float32Array(W * H), gzx = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        gzy[i] = y === 0 ? Z[i + W] - Z[i] : y === H - 1 ? Z[i] - Z[i - W] : (Z[i + W] - Z[i - W]) / 2;
        gzx[i] = x === 0 ? Z[i + 1] - Z[i] : x === W - 1 ? Z[i] - Z[i - 1] : (Z[i + 1] - Z[i - 1]) / 2;
      }
    }

    // fill gradient (bottom -> top) with a little noise
    const noise = bicubicNoise(H, W, 6, 6, rng);
    const kpx = new Float32Array(W * H);
    let kmin = Infinity, kmax = -Infinity;
    for (let i = 0; i < W * H; i++) {
      const ny = clamp((Yp[i] + 1) / 2.26, 0, 1);
      const v = 0.78 * ny + 0.14 * Math.abs(Xp[i]) / 1.14 + 0.08 * noise[i];
      kpx[i] = v;
      if (inside[i]) {
        if (v < kmin) kmin = v;
        if (v > kmax) kmax = v;
      }
    }
    for (let i = 0; i < W * H; i++) kpx[i] = (kpx[i] - kmin) / (kmax - kmin);

    // ---- per cell tables -------------------------------------------------
    const F = (n) => new Float32Array(n);
    const signedC = F(NC), dinC = F(NC), kC = F(NC);
    const Xc = F(NC), Yc = F(NC), sinAc = F(NC), cosAc = F(NC), wposC = F(NC);
    const insideC = F(NC), ringC = F(NC), haloC = F(NC);
    const nxC = F(NC), nyC = F(NC), nzC = F(NC), radC = F(NC);
    const rnd = F(NC), rnd2 = F(NC), phc = F(NC), spc = F(NC);
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const idx = r * C + c;
        const px = Math.floor((c + 0.5) * CW), py = Math.floor((r + 0.5) * CH);
        const p = py * W + px;
        const X = Xp[p], Y = Yp[p], sg = signedD[p], din = dIn[p];
        signedC[idx] = sg;
        dinC[idx] = din;
        kC[idx] = kpx[p];
        Xc[idx] = X; Yc[idx] = Y;
        sinAc[idx] = Math.sin(7 * X);
        cosAc[idx] = Math.cos(7 * X);
        wposC[idx] = (X * 0.7 - Y * 0.7 + 1.6) / 3.2;
        const ins = sg > -2 ? 1 : 0;
        insideC[idx] = ins;
        ringC[idx] = Math.exp(-Math.max(din, 0) / 18) * ins;
        haloC[idx] = Math.exp(-Math.max(-sg, 0) / 14) * (1 - ins) * (sg > -40 ? 1 : 0);
        const ax = -gzx[p], ay = -gzy[p], az = 1;
        const ln = Math.hypot(ax, ay, az);
        nxC[idx] = ax / ln; nyC[idx] = ay / ln; nzC[idx] = az / ln;
        radC[idx] = Math.hypot(X, (Y - 0.2) * 0.95);
        rnd[idx] = rng(); rnd2[idx] = rng(); phc[idx] = rng() * 6.28;
        spc[idx] = 0.8 + rng() * 2.2;
      }
    }

    // ---- glyph atlas -----------------------------------------------------
    const CHARS = ".,:;'`-~+=/|ox?*X#%&8@$HBMW";
    const KHI = 4;
    const raster = (ch, k) => {
      const ss = k * 2;
      const cv = document.createElement('canvas');
      cv.width = CW * ss; cv.height = CH * ss;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#000';
      g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = '#fff';
      g.font = 10 * ss + 'px ' + MONO;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillText(ch, cv.width / 2, 9 * ss);
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      const tw = CW * k, th = CH * k;
      const out = new Float32Array(tw * th);
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          let s = 0;
          for (let dy = 0; dy < 2; dy++) {
            for (let dx = 0; dx < 2; dx++) s += d[((y * 2 + dy) * cv.width + x * 2 + dx) * 4];
          }
          out[y * tw + x] = s / (4 * 255);
        }
      }
      return out;
    };
    const loTiles = [], hiTiles = [];
    for (const ch of CHARS) { loTiles.push(raster(ch, 1)); hiTiles.push(raster(ch, KHI)); }
    const order = loTiles.map((_, i) => i).sort((a, b) => {
      const ma = loTiles[a].reduce((s, v) => s + v, 0) / loTiles[a].length;
      const mb = loTiles[b].reduce((s, v) => s + v, 0) / loTiles[b].length;
      return ma - mb;
    });
    const NG = order.length + 1;
    const lw = CW, lh = CH, hw = CW * KHI, hh = CH * KHI;
    const INK = 0.85;
    const atlasLo = new Uint8Array(NG * lw * lh);
    const atlasHi = new Uint8Array(NG * hw * hh);
    for (let g = 1; g <= order.length; g++) {
      const lo = loTiles[order[g - 1]], hi = hiTiles[order[g - 1]];
      for (let i = 0; i < lw * lh; i++) atlasLo[g * lw * lh + i] = Math.round(lo[i] * INK * 255);
      for (let i = 0; i < hw * hh; i++) atlasHi[g * hw * hh + i] = Math.round(hi[i] * INK * 255);
    }

    // ---- big phrase coverage --------------------------------------------
    const textCov = (lines, size, baseY, gap) => {
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#fff';
      g.font = '800 ' + size + 'px ' + SANS;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      let y = baseY;
      for (const ln of lines) { g.fillText(ln, W / 2, y); y += gap; }
      const d = g.getImageData(0, 0, W, H).data;
      const cov = new Float32Array(NC);
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          let s = 0;
          for (let dy = 0; dy < CH; dy++) {
            const row = (r * CH + dy) * W * 4;
            for (let dx = 0; dx < CW; dx++) s += d[row + (c * CW + dx) * 4];
          }
          cov[r * C + c] = clamp((s / (CW * CH * 255)) * 1.7, 0, 1);
        }
      }
      return cov;
    };
    const covIn = textCov(['I love', 'you'], 190, 305, 205);
    const covCe = textCov(['I love', 'you'], 104, 330, 112);

    // ---- timing tables ---------------------------------------------------
    const spIn = F(C), offIn = F(C);
    for (let c = 0; c < C; c++) { spIn[c] = 90 + 70 * rng(); offIn[c] = 0.15 * rng(); }

    const tn = bicubicNoise(R, C, 5, 8, rng);
    const tdc = F(NC);
    let tmin = Infinity, tmax = -Infinity;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const v = (T_HOLD + T_DISS * (0.55 * c / C + 0.45 * tn[r * C + c]));
        tdc[r * C + c] = v;
        if (v < tmin) tmin = v;
        if (v > tmax) tmax = v;
      }
    }
    for (let i = 0; i < NC; i++) tdc[i] = T_HOLD + T_DISS * (tdc[i] - tmin) / (tmax - tmin);

    const spAm = F(C), offAm = F(C);
    for (let c = 0; c < C; c++) { spAm[c] = 7 + 14 * rng(); offAm[c] = rng() * 90; }

    const tgR = F(NC), tgG = F(NC), tgB = F(NC);
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const i = r * C + c;
        tgR[i] = 1;
        tgG[i] = clamp(0.86 - 0.62 * clamp((r - 14) / 34, 0, 1), 0, 1);
        tgB[i] = 0.66 + 0.12 * r / R + 0.12 * c / C;
      }
    }

    // ---- particles -------------------------------------------------------
    const litCells = [];
    for (let i = 0; i < NC; i++) if (covIn[i] > 0.3) litCells.push(i);
    const NP = litCells.length;

    const invEase = (y) => 0.5 - Math.sin(Math.asin(clamp(1 - 2 * y, -1, 1)) / 3);
    const P0x = F(NP), P0y = F(NP), ptd = F(NP);
    for (let k = 0; k < NP; k++) {
      const i = litCells[k], r = (i / C) | 0, c = i % C;
      P0x[k] = (c + 0.5) * CW + uni(-3, 3);
      P0y[k] = (r + 0.5) * CH + uni(-5, 5);
      ptd[k] = tdc[i];
    }
    const cand = [];
    for (let i = 0; i < W * H; i++) if (dIn[i] > 12) cand.push(i);
    for (let k = 0; k < NP; k++) {
      const j = k + Math.floor(rng() * (cand.length - k));
      const t = cand[k]; cand[k] = cand[j]; cand[j] = t;
    }
    const P1x = F(NP), P1y = F(NP), Tarr = F(NP);
    for (let k = 0; k < NP; k++) {
      const p = cand[k], x = p % W, y = (p / W) | 0;
      P1x[k] = x; P1y[k] = y;
      Tarr[k] = TF0 + (TF1 - TF0) * invEase((kpx[p] + 0.4 * WF) / (1 + WF));
    }

    const idxSort = (a) => Array.from({ length: a.length }, (_, i) => i).sort((x, y) => a[x] - a[y]);
    const o0 = idxSort(ptd), o1 = idxSort(Tarr);
    const P0sx = F(NP), P0sy = F(NP), tds = F(NP);
    const P1sx = F(NP), P1sy = F(NP), Tas = F(NP);
    for (let k = 0; k < NP; k++) {
      P0sx[k] = P0x[o0[k]]; P0sy[k] = P0y[o0[k]]; tds[k] = ptd[o0[k]];
      P1sx[k] = P1x[o1[k]]; P1sy[k] = P1y[o1[k]]; Tas[k] = Tarr[o1[k]];
    }
    const launch = F(NP), flight = F(NP), swirl = F(NP);
    const Cpx = F(NP), Cpy = F(NP), ph1 = F(NP), ph2 = F(NP), boostP = F(NP);
    for (let k = 0; k < NP; k++) {
      launch[k] = Math.max(tds[k] + 0.05, Tas[k] - (1.1 + 0.8 * rng()));
    }
    for (let k = 0; k < NP; k++) Tas[k] = Math.max(Tas[k], launch[k] + 0.9);
    for (let k = 0; k < NP; k++) {
      flight[k] = Tas[k] - launch[k];
      swirl[k] = (rng() * 2 - 1) * 0.7;
    }
    for (let k = 0; k < NP; k++) {
      const dx = P1sx[k] - P0sx[k], dy = P1sy[k] - P0sy[k];
      Cpx[k] = (P0sx[k] + P1sx[k]) / 2 + -dy * swirl[k] * 0.35;
      Cpy[k] = (P0sy[k] + P1sy[k]) / 2 + dx * swirl[k] * 0.35;
    }
    for (let k = 0; k < NP; k++) { ph1[k] = rng() * 6.28; ph2[k] = rng() * 6.28; }
    for (let k = 0; k < NP; k++) boostP[k] = 0.6 + 0.7 * rng();

    // ---- words -----------------------------------------------------------
    const ceRmin = (() => { let m = R; for (let i = 0; i < NC; i++) if (covCe[i] > 0.2) m = Math.min(m, (i / C) | 0); return m; })();
    const ceRmax = (() => { let m = -1; for (let i = 0; i < NC; i++) if (covCe[i] > 0.2) m = Math.max(m, (i / C) | 0); return m; })();
    const ceCmin = (() => { let m = C; for (let i = 0; i < NC; i++) if (covCe[i] > 0.2) m = Math.min(m, i % C); return m; })();
    const ceCmax = (() => { let m = -1; for (let i = 0; i < NC; i++) if (covCe[i] > 0.2) m = Math.max(m, i % C); return m; })();
    const prot = [ceRmin - 3, ceRmax + 3, ceCmin - 6, ceCmax + 6];
    const occ = new Uint8Array(NC);
    for (let r = Math.max(0, prot[0]); r <= Math.min(R - 1, prot[1]); r++) {
      for (let c = Math.max(0, prot[2]); c <= Math.min(C - 1, prot[3]); c++) occ[r * C + c] = 1;
    }
    const WORDS = [];
    const free = (r, c0, n2) => {
      for (let rr = r; rr < r + 2; rr++) {
        for (let cc = c0; cc < c0 + n2; cc++) {
          if (rr < 0 || rr >= R || cc < 0 || cc >= C) return false;
          if (dinC[rr * C + cc] < 5) return false;
        }
      }
      const rb = Math.max(r - 1, 0), re = Math.min(r + 2, R - 1);
      const cb = Math.max(c0 - 2, 0), ce = Math.min(c0 + n2 + 1, C - 1);
      for (let rr = rb; rr <= re; rr++) {
        for (let cc = cb; cc <= ce; cc++) if (occ[rr * C + cc]) return false;
      }
      return true;
    };
    const place = (s) => {
      const n2 = 2 * s.length;
      for (let tries = 0; tries < 4000; tries++) {
        const r = ri(4, R - 6);
        const c0 = ri(2, C - n2 - 2);
        if (c0 + n2 >= C || r + 1 >= R) continue;
        if (!free(r, c0, n2)) continue;
        for (let rr = r; rr < r + 2; rr++) for (let cc = c0; cc < c0 + n2; cc++) occ[rr * C + cc] = 1;
        WORDS.push({
          s, n: s.length, r, c0,
          col: [[1.0, 0.45, 0.76], [1.0, 0.82, 0.92], [1.0, 0.42, 0.92], [1.0, 0.62, 0.80]][ri(0, 4)],
          ph: rng() * 6.28,
        });
        return true;
      }
      return false;
    };
    const orderLong = [];
    for (let i = 0; i < 90; i++) orderLong.push(LANGS[i % 30]);
    orderLong.sort((a, b) => b.length - a.length);
    for (const s of orderLong) place(s);

    const rest = [];
    for (let i = 0; i < 60; i++) rest.push(LANGS[i % 30]);
    rest.sort((a, b) => a.length - b.length);
    for (const s of rest) {
      if (WORDS.length >= 60) break;
      const n2 = 2 * s.length;
      const rs = [], cs = [];
      for (let r = 3; r < R - 5; r++) rs.push(r);
      for (let c = 2; c < C - n2 - 2; c++) cs.push(c);
      for (let i = rs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = rs[i]; rs[i] = rs[j]; rs[j] = t; }
      for (let i = cs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = cs[i]; cs[i] = cs[j]; cs[j] = t; }
      let done = false;
      for (const r of rs) {
        for (const c0 of cs.slice(0, 60)) {
          if (c0 + n2 >= C) continue;
          if (!free(r, c0, n2)) continue;
          for (let rr = r; rr < r + 2; rr++) for (let cc = c0; cc < c0 + n2; cc++) occ[rr * C + cc] = 1;
          WORDS.push({
            s, n: s.length, r, c0,
            col: [[1.0, 0.45, 0.76], [1.0, 0.82, 0.92], [1.0, 0.42, 0.92], [1.0, 0.62, 0.80]][ri(0, 4)],
            ph: rng() * 6.28,
          });
          done = true;
          break;
        }
        if (done) break;
      }
    }
    for (const w of WORDS) {
      w.rank = Math.hypot((w.c0 + w.n - 60) / 60, (w.r - 32) / 20) + 0.35 * rng();
    }
    const rankIdx = idxSort(WORDS.map((w) => w.rank));
    rankIdx.forEach((wi, k) => {
      WORDS[wi].ta = 7.0 + 8.4 * k / Math.max(WORDS.length - 1, 1);
    });

    // ---- word sprite atlas ----------------------------------------------
    const PAD = 4, SCL = 2;
    const adv = CW2 * SCL, sh = CH2 * SCL;
    let atlasW = 0;
    for (const w of WORDS) atlasW = Math.max(atlasW, w.n * adv + PAD * 2);
    const nap = document.createElement('canvas');
    nap.width = atlasW; nap.height = WORDS.length * (sh + PAD * 2) + PAD * 2;
    const ng = nap.getContext('2d');
    ng.fillStyle = '#fff';
    ng.font = 'bold ' + 20 * SCL + 'px ' + MONO;
    ng.textAlign = 'center';
    ng.textBaseline = 'alphabetic';
    WORDS.forEach((w, i) => {
      const oy = PAD + i * (sh + PAD * 2);
      w.uv = [PAD / nap.width, oy / nap.height, (w.n * adv) / nap.width, sh / nap.height];
      for (let j = 0; j < w.n; j++) ng.fillText(w.s[j], PAD + j * adv + adv / 2, oy + 17 * SCL);
    });

    const ncv = document.createElement('canvas');
    ncv.width = adv; ncv.height = sh;
    const ncx = ncv.getContext('2d');
    ncx.fillStyle = '#fff';
    ncx.font = 'bold ' + 20 * SCL + 'px ' + MONO;
    ncx.textAlign = 'center';
    ncx.textBaseline = 'alphabetic';
    ncx.fillText('_', adv / 2, 17 * SCL);

    // ---- rising hearts + stars -------------------------------------------
    const PATS = [
      { w: 5, h: 4, d: [0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0] },
      { w: 7, h: 6, d: [0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0] },
    ];
    const fl = [];
    for (let i = 0; i < 18; i++) {
      const big = rng() < 0.45;
      fl.push({
        p: big ? PATS[1] : PATS[0],
        x: uni(22, 98), y: uni(40, 56),
        ts: 18.3 + rng() * 3.6, dur: uni(2.6, 3.8),
        rise: uni(14, 26), amp: uni(2, 5), ph: rng() * 6.28,
      });
    }
    const starPool = [];
    for (let i = 0; i < NC; i++) if (signedC[i] < -22) starPool.push(i);
    for (let k = starPool.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      const t = starPool[k]; starPool[k] = starPool[j]; starPool[j] = t;
    }
    const stIdx = starPool.slice(0, 170);
    const stPh = F(stIdx.length), stSp = F(stIdx.length);
    for (let k = 0; k < stIdx.length; k++) { stPh[k] = rng() * 6.28; stSp[k] = 1.2 + rng() * 2.5; }

    // ---- palette ---------------------------------------------------------
    const PL = [0, 0.35, 0.65, 0.9, 1.25];
    const PR = [0.5, 1.0, 1.0, 1.0, 1.0];
    const PG = [0.02, 0.09, 0.28, 0.58, 0.92];
    const PB = [0.2, 0.34, 0.58, 0.76, 0.96];
    const PAL_N = 512;
    const palR = F(PAL_N), palG = F(PAL_N), palB = F(PAL_N);
    const interp = (l, arr) => {
      if (l <= PL[0]) return arr[0];
      for (let i = 1; i < PL.length; i++) {
        if (l <= PL[i]) {
          const f = (l - PL[i - 1]) / (PL[i] - PL[i - 1]);
          return arr[i - 1] + (arr[i] - arr[i - 1]) * f;
        }
      }
      return arr[arr.length - 1];
    };
    for (let i = 0; i < PAL_N; i++) {
      const l = (i / (PAL_N - 1)) * 1.25;
      palR[i] = interp(l, PR);
      palG[i] = interp(l, PG);
      palB[i] = interp(l, PB);
    }
    const palAt = (l) => clamp(Math.round((clamp(l, 0, 1.25) / 1.25) * (PAL_N - 1)), 0, PAL_N - 1);

    // ---- per frame state -------------------------------------------------
    const lum = F(NC), lumR = F(NC), tw = F(NC), cw = F(NC), lumH = F(NC);
    const wcB = F(NC), clA = F(NC), dilB = F(NC);
    const occW = new Uint8Array(NC);
    const head = F(C);
    const posX = F(NP), posY = F(NP), vis = F(NP);

    const beatPulse = (t) => {
      const T = 60 / 72, ph = fract(t / T);
      return [Math.exp(-8 * ph) + 0.5 * Math.exp(-8 * fract(ph - 0.27)), ph];
    };

    const pstate = (t) => {
      for (let k = 0; k < NP; k++) {
        const u = clamp((t - launch[k]) / flight[k], 0, 1);
        const e = sst5(u);
        const b1 = (1 - e) * (1 - e), b2 = 2 * (1 - e) * e, b3 = e * e;
        const wob = 2.0 * (1 - sst(u * 8));
        posX[k] = b1 * P0sx[k] + b2 * Cpx[k] + b3 * P1sx[k] + Math.sin(ph1[k] + 2 * t) * wob;
        posY[k] = b1 * P0sy[k] + b2 * Cpy[k] + b3 * P1sy[k] + Math.cos(ph2[k] + 2.3 * t) * wob;
        vis[k] = sst((t - tds[k]) / 0.12) * (1 - sst((u - 0.82) / 0.18)) * boostP[k];
      }
    };

    const splat = (acc, x, y, w) => {
      if (x < 0 || x >= C || y < 0 || y >= R) return;
      acc[y * C + x] += w;
    };
    const pacc = new Float32Array(NC);
    const LAGS = [[0, 1.0], [0.035, 0.6], [0.07, 0.4], [0.105, 0.25], [0.14, 0.12]];

    const addPattern = (L, pat, y, x, a) => {
      const h = pat.h, w = pat.w;
      const y0 = Math.floor(y), x0 = Math.floor(x);
      const fy = y - y0, fx = x - x0;
      const put = (yy, xx, ww) => {
        if (yy < 0 || xx < 0 || yy + h > R || xx + w > C) return;
        for (let j = 0; j < h; j++) {
          for (let i = 0; i < w; i++) {
            const v = pat.d[j * w + i];
            if (v) L[(yy + j) * C + xx + i] += v * (a * ww);
          }
        }
      };
      put(y0, x0, (1 - fy) * (1 - fx));
      put(y0, x0 + 1, (1 - fy) * fx);
      put(y0 + 1, x0, fy * (1 - fx));
      put(y0 + 1, x0 + 1, fy * fx);
    };

    function frame(t, out8) {
      lum.fill(0); lumR.fill(0); tw.fill(0); cw.fill(0);
      occW.fill(0);

      const amp = sst((t - 6.6) / 1.5);
      const bp = beatPulse(t);
      const pv = bp[0], bph = bp[1];
      const pulse = pv * amp;
      const gain = 1 + 0.2 * pulse;

      const wavA = sst((t - 18.5) / 0.8);
      const wshift = fract((t - 18.8) / 1.6) * 1.5 - 0.25;
      for (let i = 0; i < NC; i++) {
        const d = (wposC[i] - wshift) / 0.13;
        wcB[i] = Math.exp(-d * d) * wavA;
      }

      // intro rain -> phrase
      if (t < TF0 + 0.8) {
        const ampIn = 1 - sst((t - 1.15) / 0.7);
        const fadeIn = sst(t / 0.12);
        for (let c = 0; c < C; c++) head[c] = (t - offIn[c]) * spIn[c];
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            const i = r * C + c;
            const dd = head[c] - r;
            let trail = dd >= 0 && dd < 14 ? 1 - dd / 14 : 0;
            trail *= ampIn;
            if (dd >= 0 && dd < 1.5) trail = 1.2 * ampIn;
            const dec = dd >= 0 ? 1 : 0;
            const flash = dec * Math.exp(-Math.max(dd, 0) / spIn[c] / 0.16);
            const txt = covIn[i] * dec * (1 - sst((t - tdc[i]) / 0.22)) * fadeIn;
            lum[i] += clamp(txt * (1 + 0.35 * flash), 0, 1.25);
            tw[i] = clamp(txt * 1.5, 0, 1);
            const tr = trail * 0.9 * (covIn[i] < 0.05 ? 1 : 0);
            if (tr > lumR[i]) lumR[i] = tr;
          }
        }
      }

      // heart
      if (t > TF0 - 0.05) {
        const p = sst((t - TF0) / (TF1 - TF0));
        const c3t = Math.cos(3 * t), s3t = Math.sin(3 * t);
        const a = 0.4 * t;
        let Lx = -0.5 * Math.cos(0.8 * a) + 0.25 * Math.sin(a);
        let Ly = -0.55 + 0.18 * Math.sin(1.3 * a);
        let Lz = 0.7;
        const ln = Math.hypot(Lx, Ly, Lz);
        Lx /= ln; Ly /= ln; Lz /= ln;
        let Hx = Lx, Hy = Ly, Hz = Lz + 1;
        const hn = Math.hypot(Hx, Hy, Hz);
        Hx /= hn; Hy /= hn; Hz /= hn;
        const hfade = 1 - sst((p - 0.88) / 0.12);
        const haloGain = 0.34 * sst((p - 0.2) / 0.5) * gain;
        const sonar = amp > 0.01;
        const rr = bph * 1.9;
        const sonarAmp = 0.55 * amp * Math.pow(Math.max(0, 1 - bph), 1.3);
        const starOn = t > 2.6 ? sst((t - 2.6) / 1.2) : 0;

        for (let i = 0; i < NC; i++) {
          const kt = kC[i] + 0.022 * (sinAc[i] * c3t + cosAc[i] * s3t);
          const q = (p * (1 + WF) - kt) / WF;
          const sc = sst5(q) * insideC[i];
          const hq = (q - 0.3) / 0.24;
          const hl = Math.exp(-hq * hq) * insideC[i] * hfade;
          const diff = clamp(nxC[i] * Lx + nyC[i] * Ly + nzC[i] * Lz, 0, 1);
          const spec = Math.pow(clamp(nxC[i] * Hx + nyC[i] * Hy + nzC[i] * Hz, 0, 1), 60);
          const shade = 0.16 + 0.44 * diff + 0.5 * spec + 0.05 * Math.sin(phc[i] + t * spc[i]);
          let v = sc * (shade + 0.42 * ringC[i]) * gain + 0.38 * hl;
          v += haloC[i] * haloGain;
          v += wcB[i] * sc * 0.16;
          if (sonar) {
            const d = (radC[i] - rr) / 0.07;
            if (radC[i] > 0.9) v += sonarAmp * Math.exp(-d * d);
          }
          lumH[i] = v;
        }
        if (starOn > 0) {
          for (let k = 0; k < stIdx.length; k++) {
            const s = Math.max(0, Math.sin(t * stSp[k] + stPh[k]));
            lumH[stIdx[k]] += 0.6 * Math.pow(s, 8) * starOn;
          }
        }
        if (t > 18.3) {
          for (const h of fl) {
            const u = (t - h.ts) / h.dur;
            if (u > 0 && u < 1) {
              const al = sst(u / 0.15) * (1 - sst((u - 0.65) / 0.35));
              addPattern(lumH, h.p, h.y - h.rise * Math.pow(u, 0.85), h.x + h.amp * Math.sin(h.ph + u * 5), al * 1.05);
            }
          }
        }
        for (let i = 0; i < NC; i++) {
          const v = clamp(lumH[i], 0, 1.25);
          if (v > lum[i]) lum[i] = v;
        }
      }

      // particles
      if (t > 1 && t < TF1 + 0.6) {
        pacc.fill(0);
        for (const [lag, lw] of LAGS) {
          pstate(t - lag);
          for (let k = 0; k < NP; k++) {
            const w = vis[k] * lw;
            if (w <= 0.01) continue;
            const x = posX[k] / CW - 0.5, y = posY[k] / CH - 0.5;
            const x0 = Math.floor(x), y0 = Math.floor(y);
            const fx = x - x0, fy = y - y0;
            splat(pacc, x0, y0, (1 - fx) * (1 - fy) * w);
            splat(pacc, x0 + 1, y0, fx * (1 - fy) * w);
            splat(pacc, x0, y0 + 1, (1 - fx) * fy * w);
            splat(pacc, x0 + 1, y0 + 1, fx * fy * w);
          }
        }
        for (let i = 0; i < NC; i++) {
          const v = clamp(pacc[i] * 0.6, 0, 1.2);
          if (v > lum[i]) lum[i] = v;
        }
      }

      // ambient rain outside the heart
      if (t > 1.9) {
        const s = 0.08 * sst((t - 1.9) / 1.5), M = R + 24;
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            const i = r * C + c;
            if (!(signedC[i] < -14)) continue;
            let d = (t * spAm[c] + offAm[c] - r) % M;
            if (d < 0) d += M;
            if (d >= 16) continue;
            const v = (1 - d / 16) * s;
            if (v > lumR[i]) lumR[i] = v;
          }
        }
      }

      // big phrase inside the heart
      if (t > T_CENTER) {
        const clv = sst((t - T_CENTER) / 0.3);
        for (let i = 0; i < NC; i++) clA[i] = covCe[i] * clv;
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            let m = 0;
            for (let dy = -1; dy <= 1; dy++) {
              const rr2 = r + dy;
              if (rr2 < 0 || rr2 >= R) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const cc2 = c + dx;
                if (cc2 < 0 || cc2 >= C) continue;
                const v = clA[rr2 * C + cc2];
                if (v > m) m = v;
              }
            }
            dilB[r * C + c] = m;
          }
        }
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            const i = r * C + c;
            const tdl = T_CENTER + 0.5 + 0.8 * (0.55 * c / C + 0.45 * rnd[i]);
            const cl = clA[i];
            lum[i] *= 1 - 0.92 * clamp(dilB[i] * 1.5, 0, 1);
            if (t >= tdl) {
              const flash = Math.exp(-Math.max(t - tdl, 0) / 0.25);
              const lc = clamp(cl * (1.05 + 0.4 * flash), 0, 1.25);
              if (lc > lum[i]) lum[i] = lc;
            } else if (cl > 0.2) {
              lum[i] = 0.95;
              lumR[i] = 0.95;
            }
            cw[i] = clamp(cl * 1.4, 0, 1);
          }
        }
      }

      // typed words
      const wordDraws = [];
      if (t > 7) {
        for (const w of WORDS) {
          if (t < w.ta) continue;
          const k = Math.min(w.n, Math.floor((t - w.ta) / TYPE_DT) + 1);
          const c1 = Math.min(C, w.c0 + 2 * k + 2);
          for (let r = w.r; r < w.r + 2 && r < R; r++) {
            for (let c = Math.max(0, w.c0); c < c1; c++) occW[r * C + c] = 1;
          }
          wordDraws.push([w, k]);
        }
        for (let i = 0; i < NC; i++) if (occW[i]) lum[i] = 0;
      }

      // ---- compose cells
      for (let i = 0; i < NC; i++) {
        let l = lum[i];
        const lr = lumR[i];
        const useRand = lr >= l && lr > 0.02;
        if (lr > l) l = lr;
        let ii;
        if (useRand) {
          const r = (i / C) | 0, c = i % C;
          const step = Math.floor(t * 14);
          ii = 1 + ((r * 73 + c * 151 + step * 997 + Math.floor(rnd[i] * 1000)) % (NG - 1));
        } else {
          const step = Math.floor(t * 7);
          const jit = rnd2[i] < 0.1 ? Math.sin(phc[i] * 40 + step * 1.7) * 0.5 + 0.5 : rnd[i];
          ii = Math.round(clamp(l, 0, 1.25) * (NG - 1) + 1.4 * (jit - 0.5));
          ii = clamp(ii, 0, NG - 1);
        }
        if (l < 0.04) ii = 0;

        const pi = palAt(l + 0.03);
        let r = palR[pi], g = palG[pi], b = palB[pi];
        const twv = tw[i];
        if (twv > 0) {
          const ll = clamp(l, 0, 1.2);
          r = r * (1 - twv) + twv * tgR[i] * ll;
          g = g * (1 - twv) + twv * tgG[i] * ll;
          b = b * (1 - twv) + twv * tgB[i] * ll;
        }
        const cwv = cw[i];
        if (cwv > 0) {
          const ll = clamp(l, 0, 1.2);
          r = r * (1 - cwv) + cwv * ll;
          g = g * (1 - cwv) + cwv * 0.86 * ll;
          b = b * (1 - cwv) + cwv * 0.93 * ll;
        }
        const o = i * 4;
        out8[o] = Math.round(clamp(r * 0.5, 0, 1) * 255);
        out8[o + 1] = Math.round(clamp(g * 0.5, 0, 1) * 255);
        out8[o + 2] = Math.round(clamp(b * 0.5, 0, 1) * 255);
        out8[o + 3] = ii;
      }

      // ---- word + caret quads
      const quads = [];
      for (const [w, k] of wordDraws) {
        const wv = wcB[w.r * C + Math.min(w.c0 + w.n, C - 1)];
        const boost = (0.88 + 0.12 * Math.sin(t * 2.2 + w.ph)) * (1 + 0.3 * wv) * gain;
        quads.push({
          x: w.c0 * CW, y: w.r * CH, w: CW2 * k, h: CH2,
          u0: w.uv[0], v0: w.uv[1], du: w.uv[2] * k / w.n, dv: w.uv[3],
          col: w.col, boost, caret: false,
        });
        const blink = Math.floor(t * 7) % 2 === 0;
        const typing = k < w.n || (t - w.ta < w.n * TYPE_DT + 0.5 && k >= w.n);
        if (blink && typing) {
          const kk = Math.min(k, w.n - 1);
          const x0 = w.c0 * CW + CW2 * kk;
          if (x0 + CW2 <= W) {
            quads.push({ x: x0, y: w.r * CH, w: CW2, h: CH2, u0: 0, v0: 0, du: 1, dv: 1, col: [1, 0.9, 0.95], boost: 1, caret: true });
          }
        }
      }

      let zoom = 1;
      if (pulse > 1e-3) zoom = 1 + 0.016 * pulse;
      return { quads, zoom };
    }

    return {
      frame,
      atlasLo, atlasHi, NG, lw, lh, hw, hh,
      wordAtlas: nap, caretAtlas: ncv,
    };
  }

  // ------------------------------------------------------------------ sound
  // "JMSN - Love Me" from ./Sound, played through an audio element so it
  // streams instead of decoding 6 MB up front. Short fades keep the record
  // player from clicking when it starts and stops.
  function createTrack(src, onChange) {
    const el = new Audio();
    el.src = src;
    el.preload = 'auto';
    el.volume = 0;
    el.loop = false;
    el.id = 'track';
    el.setAttribute('playsinline', '');
    el.style.display = 'none';
    document.body.appendChild(el);

    const VOL = 0.85;
    let want = false;
    let on = false;
    let raf = 0;

    const emit = () => { if (onChange) onChange(want, on); };

    function fadeTo(target, ms) {
      if (raf) cancelAnimationFrame(raf);
      const from = el.volume;
      const t0 = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / ms);
        el.volume = clamp(from + (target - from) * k, 0, 1);
        raf = k < 1 ? requestAnimationFrame(step) : 0;
      };
      raf = requestAnimationFrame(step);
    }

    function start() {
      want = true;
      const p = el.play();
      if (p && p.then) {
        p.then(() => {
          on = true;
          fadeTo(VOL, 900);
          emit();
        }).catch(() => {
          want = false;
          on = false;
          emit();
        });
      } else {
        on = true;
        fadeTo(VOL, 900);
        emit();
      }
    }

    function stop() {
      want = false;
      on = false;
      fadeTo(0, 380);
      setTimeout(() => { if (!want) el.pause(); }, 400);
      emit();
    }

    el.addEventListener('ended', () => {
      want = false;
      on = false;
      el.volume = 0;
      emit();
    });

    window.addEventListener('pagehide', () => { el.pause(); });

    return {
      play: start,
      stop,
      isOn: () => on,
      setPaused(p) {
        if (!want) return;
        if (p) {
          on = false;
          fadeTo(0, 320);
          setTimeout(() => { if (want && !on) el.pause(); }, 340);
          emit();
        } else {
          const pr = el.play();
          if (pr && pr.then) {
            pr.then(() => {
              on = true;
              fadeTo(VOL, 700);
              emit();
            }).catch(() => { on = false; emit(); });
          }
        }
      },
    };
  }

  // ------------------------------------------------------------------ webgl

  // ------------------------------------------------------------------ webgl
  function initGL(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, powerPreference: 'high-performance',
    });
    return gl || null;
  }

  const VS_QUAD = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = (aPos + 1.0) * 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const VS_COMP = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2((aPos.x + 1.0) * 0.5, 1.0 - (aPos.y + 1.0) * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const FS_CELL = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2D uCell;
uniform sampler2DArray uAtlas;
uniform vec2 uGrid;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 g = vUv * uGrid;
  vec2 ci = floor(g);
  ivec2 cid = clamp(ivec2(ci), ivec2(0), ivec2(uGrid) - 1);
  vec2 local = g - ci;
  vec4 info = texelFetch(uCell, cid, 0);
  float layer = floor(info.a * 255.0 + 0.5);
  float m = texture(uAtlas, vec3(local, layer)).r;
  o = vec4(info.rgb * 2.0 * m, 1.0);
}`;

  const VS_SPRITE = `#version 300 es
in vec2 aPos;
uniform vec4 uRect;
uniform vec4 uUv;
uniform vec2 uRes;
out vec2 vUv;
void main() {
  vec2 q = (aPos + 1.0) * 0.5;
  vec2 p = vec2(uRect.x + q.x * uRect.z, uRect.y + q.y * uRect.w);
  vUv = vec2(uUv.x + q.x * uUv.z, uUv.y + q.y * uUv.w);
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, p.y / uRes.y * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FS_SPRITE = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec3 uTint;
uniform float uBoost;
in vec2 vUv;
out vec4 o;
void main() {
  float a = texture(uTex, vUv).a;
  o = vec4(uTint * uBoost * a, a);
}`;

  const FS_DOWN = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUv + vec2(-uTexel.x, -uTexel.y) * 0.25);
  c += texture(uTex, vUv + vec2(uTexel.x, -uTexel.y) * 0.25);
  c += texture(uTex, vUv + vec2(-uTexel.x, uTexel.y) * 0.25);
  c += texture(uTex, vUv + vec2(uTexel.x, uTexel.y) * 0.25);
  o = c * 0.25;
}`;

  const FS_BLUR = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uSigma;
uniform int uRadius;
in vec2 vUv;
out vec4 o;
void main() {
  vec3 s = texture(uTex, vUv).rgb;
  float ws = 1.0;
  float k = -0.5 / (uSigma * uSigma);
  for (int i = 1; i <= 32; i++) {
    if (i > uRadius) break;
    float w = exp(float(i * i) * k);
    s += (texture(uTex, vUv + uDir * float(i)).rgb + texture(uTex, vUv - uDir * float(i)).rgb) * w;
    ws += 2.0 * w;
  }
  o = vec4(s / ws, 1.0);
}`;

  const FS_COMP = `#version 300 es
precision highp float;
uniform sampler2D uMain;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform float uZoom;
in vec2 vUv;
out vec4 o;
void main() {
  vec2 c = vec2(0.5, ${(CY / H).toFixed(6)});
  vec2 s = (vUv - c * (1.0 - uZoom)) / uZoom;
  vec3 col = texture(uMain, s).rgb;
  col += 0.45 * texture(uA, s).rgb;
  col += 0.55 * texture(uB, s).rgb;
  col += 0.60 * texture(uC, s).rgb;
  col = pow(clamp(col, 0.0, 1.0), vec3(0.95));
  float row = vUv.y * float(${H});
  if (row > float(${H - 30})) col *= clamp((float(${H}) - row) / 30.0, 0.0, 1.0);
  o = vec4(col, 1.0);
}`;

  function makeProgram(gl, vsSrc, fsSrc) {
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    const loc = {};
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(p, i);
      loc[info.name] = gl.getAttribLocation(p, info.name);
    }
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i);
      loc[info.name] = gl.getUniformLocation(p, info.name);
    }
    p.loc = loc;
    return p;
  }

  function main(scene) {
    const canvas = document.getElementById('stage');
    const gl = initGL(canvas);
    const hint = document.getElementById('hint');
    if (!gl) {
      if (hint) hint.textContent = 'this browser cannot run WebGL2';
      return;
    }

    const halfFloat = !!gl.getExtension('EXT_color_buffer_float');
    const FMT = halfFloat ? gl.RGBA16F : gl.RGBA8;
    const TYPE = halfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

    const progCell = makeProgram(gl, VS_QUAD, FS_CELL);
    const progSprite = makeProgram(gl, VS_SPRITE, FS_SPRITE);
    const progDown = makeProgram(gl, VS_QUAD, FS_DOWN);
    const progBlur = makeProgram(gl, VS_QUAD, FS_BLUR);
    const progComp = makeProgram(gl, VS_COMP, FS_COMP);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const bindQuad = (prog) => {
      const a = prog.loc.aPos;
      if (a === undefined || a < 0) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    };

    // ---- cell texture
    const cellTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, cellTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, C, R, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const cell8 = new Uint8Array(NC * 4);

    // ---- glyph atlases
    const makeAtlas = (data, w, h, n) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, w, h, n, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const atlasLo = makeAtlas(scene.atlasLo, scene.lw, scene.lh, scene.NG);
    const atlasHi = makeAtlas(scene.atlasHi, scene.hw, scene.hh, scene.NG);

    // ---- canvas textures (words / caret)
    const makeCanvasTex = (cv) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const wordTex = makeCanvasTex(scene.wordAtlas);
    const caretTex = makeCanvasTex(scene.caretAtlas);

    // ---- render targets
    let rt = null;
    let scale = 1;

    function makeRT(w, h) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, FMT, w, h, 0, gl.RGBA, TYPE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex, fb, w, h };
    }

    function freeRT(r) {
      if (!r) return;
      gl.deleteTexture(r.tex);
      gl.deleteFramebuffer(r.fb);
    }

    function buildTargets(s) {
      if (rt) {
        Object.values(rt).forEach((r) => { if (r && r.tex) freeRT(r); });
      }
      const mw = 2 * Math.ceil((W * s) / 2), mh = 2 * Math.ceil((H * s) / 2);
      const h2w = mw >> 1, h2h = mh >> 1;
      const h4w = Math.max(1, h2w >> 1), h4h = Math.max(1, h2h >> 1);
      rt = {
        main: makeRT(mw, mh),
        h2: makeRT(h2w, h2h),
        h4: makeRT(h4w, h4h),
        t0: makeRT(h2w, h2h),
        bA: makeRT(h2w, h2h),
        bB: makeRT(h4w, h4h),
        t1: makeRT(h4w, h4h),
        bC: makeRT(h4w, h4h),
      };
      canvas.width = mw;
      canvas.height = mh;
    }

    function pickScale() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const target = clamp((rect.width * dpr) / W, 1, 2);
      return target;
    }

    function drawTo(target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
      gl.viewport(0, 0, target ? target.w : canvas.width, target ? target.h : canvas.height);
    }

    function run(t) {
      const res = scene.frame(t, cell8);

      gl.bindTexture(gl.TEXTURE_2D, cellTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, C, R, gl.RGBA, gl.UNSIGNED_BYTE, cell8);

      // --- main: cells + words
      drawTo(rt.main);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);

      gl.useProgram(progCell);
      bindQuad(progCell);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cellTex);
      gl.uniform1i(progCell.loc.uCell, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, scale > 1.05 ? atlasHi : atlasLo);
      gl.uniform1i(progCell.loc.uAtlas, 1);
      gl.uniform2f(progCell.loc.uGrid, C, R);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (res.quads.length) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(progSprite);
        bindQuad(progSprite);
        gl.uniform2f(progSprite.loc.uRes, W, H);
        gl.activeTexture(gl.TEXTURE0);
        let bound = null;
        for (const q of res.quads) {
          const tex = q.caret ? caretTex : wordTex;
          if (tex !== bound) {
            gl.bindTexture(gl.TEXTURE_2D, tex);
            bound = tex;
          }
          gl.uniform1i(progSprite.loc.uTex, 0);
          gl.uniform4f(progSprite.loc.uRect, q.x, q.y, q.w, q.h);
          gl.uniform4f(progSprite.loc.uUv, q.u0, q.v0, q.du, q.dv);
          gl.uniform3f(progSprite.loc.uTint, q.col[0], q.col[1], q.col[2]);
          gl.uniform1f(progSprite.loc.uBoost, q.boost);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.disable(gl.BLEND);
      }

      // --- downsample
      gl.useProgram(progDown);
      bindQuad(progDown);
      drawTo(rt.h2);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rt.main.tex);
      gl.uniform1i(progDown.loc.uTex, 0);
      gl.uniform2f(progDown.loc.uTexel, 1 / rt.main.w, 1 / rt.main.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      drawTo(rt.h4);
      gl.bindTexture(gl.TEXTURE_2D, rt.h2.tex);
      gl.uniform2f(progDown.loc.uTexel, 1 / rt.h2.w, 1 / rt.h2.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // --- blur
      gl.useProgram(progBlur);
      bindQuad(progBlur);
      gl.uniform1i(progBlur.loc.uTex, 0);

      const blur = (src, tmp, dst, sigma) => {
        const r = Math.min(32, Math.max(1, Math.ceil(sigma * 3)));
        gl.uniform1f(progBlur.loc.uSigma, sigma);
        gl.uniform1i(progBlur.loc.uRadius, r);

        drawTo(tmp);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform2f(progBlur.loc.uDir, 1 / src.w, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        drawTo(dst);
        gl.bindTexture(gl.TEXTURE_2D, tmp.tex);
        gl.uniform2f(progBlur.loc.uDir, 0, 1 / src.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };

      blur(rt.h2, rt.t0, rt.bA, 2.2 * scale);
      blur(rt.h4, rt.t1, rt.bB, 4.0 * scale);
      blur(rt.h4, rt.t1, rt.bC, 10.0 * scale);

      // --- composite
      drawTo(null);
      gl.useProgram(progComp);
      bindQuad(progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rt.main.tex);
      gl.uniform1i(progComp.loc.uMain, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, rt.bA.tex);
      gl.uniform1i(progComp.loc.uA, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, rt.bB.tex);
      gl.uniform1i(progComp.loc.uB, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, rt.bC.tex);
      gl.uniform1i(progComp.loc.uC, 3);
      gl.uniform1f(progComp.loc.uZoom, res.zoom);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // ---- sizing
    const params = new URLSearchParams(location.search);
    const seekRaw = params.has('t') ? parseFloat(params.get('t')) : NaN;
    const seek = Number.isFinite(seekRaw) ? seekRaw : null;
    let pendingScale = null;

    const resize = () => {
      const s = pickScale();
      if (Math.abs(s - scale) > 0.2) {
        scale = s;
        buildTargets(scale);
      }
    };
    window.addEventListener('resize', () => { pendingScale = true; }, { passive: true });

    scale = pickScale();
    buildTargets(scale);

    // ---- loop
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    let t = seek !== null ? ((seek % DUR) + DUR) % DUR : reduce ? 11 : 0;
    let paused = seek !== null || reduce;
    let last = 0;

    const vinylEl = document.getElementById('vinyl');
    let soundOn = false;
    let soundWant = false;
    let muted = false;
    let consumed = -1;

    const HINT_SOUND = coarse ? 'tap anywhere for sound' : 'click anywhere for sound';
    const HINT_KEYS = coarse
      ? 'tap to pause \u00b7 \u266a for sound'
      : 'click or space \u2014 pause \u00b7 r \u2014 restart';
    let hintTimer = 0;

    const fadeHint = (ms) => {
      if (!hint) return;
      clearTimeout(hintTimer);
      hint.classList.remove('faded');
      hintTimer = setTimeout(() => {
        hintTimer = 0;
        if (!paused && soundOn) hint.classList.add('faded');
      }, ms);
    };

    const syncHint = () => {
      if (!hint) return;
      hint.textContent = soundWant || soundOn ? HINT_KEYS : HINT_SOUND;
    };

    const sound = createTrack('Sound/JMSN%20-%20Love%20Me.mp3', (want, on) => {
      soundWant = want;
      soundOn = on;
      if (vinylEl) {
        vinylEl.classList.toggle('on', on);
        vinylEl.classList.toggle('armed', want);
        vinylEl.setAttribute('aria-pressed', want ? 'true' : 'false');
        vinylEl.setAttribute('aria-label', want ? 'Turn sound off' : 'Turn sound on');
      }
      syncHint();
      if (on && hintTimer === 0) fadeHint(4500);
    });

    const setSound = (v) => {
      muted = !v;
      if (v) sound.play();
      else sound.stop();
    };

    const kick = () => {
      if (muted || soundWant || soundOn) return false;
      sound.play();
      return true;
    };

    if (vinylEl) {
      vinylEl.classList.toggle('spinning', !paused);
      vinylEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (soundWant) {
          setSound(false);
        } else {
          setSound(true);
          if (paused) setPaused(false);
        }
      });
    }

    syncHint();

    // Browsers refuse audio before a user gesture. Try straight away, and if
    // that is blocked, start the music on the first interaction anywhere -
    // that first tap must not also pause the animation.
    const onGesture = (e) => {
      if (vinylEl && e.target && vinylEl.contains(e.target)) return;
      if (kick()) consumed = e.timeStamp;
    };
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true });
    kick();

    const tick = (now) => {
      if (pendingScale) { pendingScale = null; resize(); }
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (!paused) {
        t += dt;
        if (t >= DUR) t -= DUR;
      }
      run(t);
      requestAnimationFrame(tick);
    };

    const setPaused = (v) => {
      paused = v;
      if (hint) hint.classList.toggle('faded', !v);
      if (vinylEl) vinylEl.classList.toggle('spinning', !v);
      if (sound) sound.setPaused(v);
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (consumed === e.timeStamp) return;
      setPaused(!paused);
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (consumed !== e.timeStamp) setPaused(!paused);
      } else if (e.key === 'r' || e.key === 'R') {
        t = 0;
        setPaused(false);
      } else if (e.key === 'm' || e.key === 'M') {
        setSound(!soundWant);
      }
    });
    window.addEventListener('blur', () => { last = 0; });

    requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------------ start
  const boot = () => {
    const canvas = document.getElementById('stage');
    if (!canvas) return;
    try {
      const scene = buildScene();
      main(scene);
    } catch (err) {
      const hint = document.getElementById('hint');
      if (hint) hint.textContent = 'error: ' + (err && err.message ? err.message : err);
      throw err;
    }
  };

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(boot, boot);
  } else {
    boot();
  }
})();
