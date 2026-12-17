/* VectorForge conversion engine. No files or artwork leave the browser. */
(() => {
  "use strict";
  const XLINK = "http://www.w3.org/1999/xlink";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MASK_MARKER = "data-vectorforge-mask";
  const GSTEPS = 64; // blend steps used to expand gradients
  const f3 = (n) => String(+n.toFixed(3));
  const f4 = (n) => String(+n.toFixed(4));
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  // Keep artboard coordinates precise and emit plain PostScript decimals.
  function artboardNumber(n) {
    const value = Number(n.toPrecision(15));
    if (!value) return "0";
    const [mantissa, exponent] = String(value).split("e");
    if (exponent === undefined) return mantissa;
    const negative = mantissa[0] === "-" ? "-" : "";
    const [whole, fraction = ""] = mantissa.replace(/^-/, "").split(".");
    const digits = whole + fraction;
    const point = whole.length + Number(exponent);
    if (point <= 0) return negative + "0." + "0".repeat(-point) + digits;
    if (point >= digits.length)
      return negative + digits + "0".repeat(point - digits.length);
    return negative + digits.slice(0, point) + "." + digits.slice(point);
  }

  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }
  /* ---------- matrices: [a b c d e f], point -> (a x + c y + e, b x + d y + f) ---------- */
  const IDM = [1, 0, 0, 1, 0, 0];
  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  const app = (m, x, y) => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5],
  ];
  function inv(m) {
    const d = m[0] * m[3] - m[1] * m[2];
    if (!d || !isFinite(d)) return null;
    return [
      m[3] / d,
      -m[1] / d,
      -m[2] / d,
      m[0] / d,
      (m[2] * m[5] - m[3] * m[4]) / d,
      (m[1] * m[4] - m[0] * m[5]) / d,
    ];
  }
  function parseTransform(str) {
    let m = IDM;
    if (!str) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let k;
    while ((k = re.exec(str))) {
      const a = k[2]
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number);
      const v = (i, d) => (a[i] === undefined || isNaN(a[i]) ? d : a[i]);
      let t = IDM;
      switch (k[1]) {
        case "matrix":
          t = a.length === 6 && a.every(isFinite) ? a : IDM;
          break;
        case "translate":
          t = [1, 0, 0, 1, v(0, 0), v(1, 0)];
          break;
        case "scale":
          t = [v(0, 1), 0, 0, v(1, v(0, 1)), 0, 0];
          break;
        case "rotate": {
          const r = (v(0, 0) * Math.PI) / 180,
            c = Math.cos(r),
            s = Math.sin(r);
          t = [c, s, -s, c, 0, 0];
          if (a.length >= 3)
            t = mul(mul([1, 0, 0, 1, a[1], a[2]], t), [
              1,
              0,
              0,
              1,
              -a[1],
              -a[2],
            ]);
          break;
        }
        case "skewX":
          t = [1, 0, Math.tan((v(0, 0) * Math.PI) / 180), 1, 0, 0];
          break;
        case "skewY":
          t = [1, Math.tan((v(0, 0) * Math.PI) / 180), 0, 1, 0, 0];
          break;
      }
      m = mul(m, t);
    }
    return m;
  }

  /* ---------- colour ---------- */
  const cvs1 = document.createElement("canvas");
  cvs1.width = cvs1.height = 1;
  const cctx = cvs1.getContext("2d");
  function parseColor(str) {
    if (!str) return null;
    cctx.fillStyle = "#000";
    cctx.fillStyle = str;
    const a = cctx.fillStyle;
    cctx.fillStyle = "#fff";
    cctx.fillStyle = str;
    const b = cctx.fillStyle;
    if (a !== b) return null; // invalid colour string
    if (a[0] === "#") {
      return {
        r: parseInt(a.substr(1, 2), 16),
        g: parseInt(a.substr(3, 2), 16),
        b: parseInt(a.substr(5, 2), 16),
        a: 1,
      };
    }
    const m = /rgba?\(([^)]+)\)/.exec(a);
    if (!m) return null;
    const p = m[1].split(",").map((s) => parseFloat(s));
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  const blend = (c, a, base = { r: 255, g: 255, b: 255 }) => ({
    r: c.r * a + base.r * (1 - a),
    g: c.g * a + base.g * (1 - a),
    b: c.b * a + base.b * (1 - a),
  });
  function toCMYK(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const k = 1 - Math.max(r, g, b);
    if (k >= 1) return [0, 0, 0, 1];
    return [
      (1 - r - k) / (1 - k),
      (1 - g - k) / (1 - k),
      (1 - b - k) / (1 - k),
      k,
    ];
  }

  /* ============================================================
   Path geometry
   ============================================================ */
  function arcToCubics(x1, y1, rx, ry, phiDeg, fa, fs, x2, y2) {
    if (x1 === x2 && y1 === y2) return [];
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (!rx || !ry) return null;
    const phi = (phiDeg * Math.PI) / 180,
      cp = Math.cos(phi),
      sp = Math.sin(phi);
    const dx = (x1 - x2) / 2,
      dy = (y1 - y2) / 2;
    const x1p = cp * dx + sp * dy,
      y1p = -sp * dx + cp * dy;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) {
      const s = Math.sqrt(lam);
      rx *= s;
      ry *= s;
    }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let co = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
    if (fa === fs) co = -co;
    const cxp = (co * rx * y1p) / ry,
      cyp = (-co * ry * x1p) / rx;
    const cx = cp * cxp - sp * cyp + (x1 + x2) / 2,
      cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) =>
      Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dth = ang(
      (x1p - cxp) / rx,
      (y1p - cyp) / ry,
      (-x1p - cxp) / rx,
      (-y1p - cyp) / ry,
    );
    if (!fs && dth > 0) dth -= 2 * Math.PI;
    else if (fs && dth < 0) dth += 2 * Math.PI;
    const nseg = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9));
    const delta = dth / nseg,
      t = (4 / 3) * Math.tan(delta / 4);
    const out = [];
    let a = th1;
    const map = (px, py) => [
      cx + cp * rx * px - sp * ry * py,
      cy + sp * rx * px + cp * ry * py,
    ];
    for (let i = 0; i < nseg; i++) {
      const cA = Math.cos(a),
        sA = Math.sin(a),
        cB = Math.cos(a + delta),
        sB = Math.sin(a + delta);
      const c1 = map(cA - t * sA, sA + t * cA),
        c2 = map(cB + t * sB, sB - t * cB),
        p = map(cB, sB);
      out.push([c1[0], c1[1], c2[0], c2[1], p[0], p[1]]);
      a += delta;
    }
    out[out.length - 1][4] = x2;
    out[out.length - 1][5] = y2;
    return out;
  }

  function parsePathData(d) {
    const segs = [];
    const n = d.length;
    let i = 0,
      cx = 0,
      cy = 0,
      sx = 0,
      sy = 0,
      lcx = 0,
      lcy = 0,
      prev = "";
    const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y;
    const skip = () => {
      while (i < n && /[\s,]/.test(d[i])) i++;
    };
    const num = () => {
      skip();
      NUM.lastIndex = i;
      const m = NUM.exec(d);
      if (!m) throw new Error("bad number");
      i = NUM.lastIndex;
      return parseFloat(m[0]);
    };
    const flag = () => {
      skip();
      const c = d[i];
      if (c === "0" || c === "1") {
        i++;
        return +c;
      }
      throw new Error("bad flag");
    };
    let cmd = null;
    try {
      while (true) {
        skip();
        if (i >= n) break;
        const ch = d[i];
        if (/[a-zA-Z]/.test(ch)) {
          cmd = ch;
          i++;
          if (cmd === "Z" || cmd === "z") {
            if (segs.length) segs.push(["Z"]);
            cx = sx;
            cy = sy;
            prev = "Z";
            continue;
          }
        } else if (cmd === null || cmd === "Z" || cmd === "z") break;
        if (!segs.length && cmd.toUpperCase() !== "M") break;
        const rel = cmd === cmd.toLowerCase();
        const C = cmd.toUpperCase();
        switch (C) {
          case "M": {
            let x = num(),
              y = num();
            if (rel) {
              x += cx;
              y += cy;
            }
            segs.push(["M", x, y]);
            cx = sx = x;
            cy = sy = y;
            cmd = rel ? "l" : "L";
            prev = "M";
            break;
          }
          case "L": {
            let x = num(),
              y = num();
            if (rel) {
              x += cx;
              y += cy;
            }
            segs.push(["L", x, y]);
            cx = x;
            cy = y;
            prev = "L";
            break;
          }
          case "H": {
            let x = num();
            if (rel) x += cx;
            segs.push(["L", x, cy]);
            cx = x;
            prev = "L";
            break;
          }
          case "V": {
            let y = num();
            if (rel) y += cy;
            segs.push(["L", cx, y]);
            cy = y;
            prev = "L";
            break;
          }
          case "C": {
            let x1 = num(),
              y1 = num(),
              x2 = num(),
              y2 = num(),
              x = num(),
              y = num();
            if (rel) {
              x1 += cx;
              y1 += cy;
              x2 += cx;
              y2 += cy;
              x += cx;
              y += cy;
            }
            segs.push(["C", x1, y1, x2, y2, x, y]);
            lcx = x2;
            lcy = y2;
            cx = x;
            cy = y;
            prev = "C";
            break;
          }
          case "S": {
            let x2 = num(),
              y2 = num(),
              x = num(),
              y = num();
            if (rel) {
              x2 += cx;
              y2 += cy;
              x += cx;
              y += cy;
            }
            const x1 = prev === "C" ? 2 * cx - lcx : cx,
              y1 = prev === "C" ? 2 * cy - lcy : cy;
            segs.push(["C", x1, y1, x2, y2, x, y]);
            lcx = x2;
            lcy = y2;
            cx = x;
            cy = y;
            prev = "C";
            break;
          }
          case "Q": {
            let qx = num(),
              qy = num(),
              x = num(),
              y = num();
            if (rel) {
              qx += cx;
              qy += cy;
              x += cx;
              y += cy;
            }
            segs.push([
              "C",
              cx + (2 / 3) * (qx - cx),
              cy + (2 / 3) * (qy - cy),
              x + (2 / 3) * (qx - x),
              y + (2 / 3) * (qy - y),
              x,
              y,
            ]);
            lcx = qx;
            lcy = qy;
            cx = x;
            cy = y;
            prev = "Q";
            break;
          }
          case "T": {
            let x = num(),
              y = num();
            if (rel) {
              x += cx;
              y += cy;
            }
            const qx = prev === "Q" ? 2 * cx - lcx : cx,
              qy = prev === "Q" ? 2 * cy - lcy : cy;
            segs.push([
              "C",
              cx + (2 / 3) * (qx - cx),
              cy + (2 / 3) * (qy - cy),
              x + (2 / 3) * (qx - x),
              y + (2 / 3) * (qy - y),
              x,
              y,
            ]);
            lcx = qx;
            lcy = qy;
            cx = x;
            cy = y;
            prev = "Q";
            break;
          }
          case "A": {
            const rx = num(),
              ry = num(),
              rot = num(),
              fa = flag(),
              fs = flag();
            let x = num(),
              y = num();
            if (rel) {
              x += cx;
              y += cy;
            }
            const cs = arcToCubics(cx, cy, rx, ry, rot, fa, fs, x, y);
            if (cs === null) segs.push(["L", x, y]);
            else for (const c of cs) segs.push(["C", ...c]);
            cx = x;
            cy = y;
            prev = "A";
            break;
          }
          default:
            i = n;
        }
      }
    } catch (e) {
      /* keep what was parsed so far, like browsers do */
    }
    return segs;
  }

  const K = 0.5522847498;
  function ellipseSegs(cx, cy, rx, ry) {
    return [
      ["M", cx + rx, cy],
      ["C", cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry],
      ["C", cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy],
      ["C", cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry],
      ["C", cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy],
      ["Z"],
    ];
  }
  function rectSegs(x, y, w, h, rx, ry) {
    if (!rx || !ry)
      return [
        ["M", x, y],
        ["L", x + w, y],
        ["L", x + w, y + h],
        ["L", x, y + h],
        ["Z"],
      ];
    const kx = K * rx,
      ky = K * ry;
    return [
      ["M", x + rx, y],
      ["L", x + w - rx, y],
      ["C", x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry],
      ["L", x + w, y + h - ry],
      ["C", x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h],
      ["L", x + rx, y + h],
      ["C", x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry],
      ["L", x, y + ry],
      ["C", x, y + ry - ky, x + rx - kx, y, x + rx, y],
      ["Z"],
    ];
  }
  function xformSegs(segs, m) {
    return segs.map((s) => {
      if (s[0] === "Z") return s;
      const o = [s[0]];
      for (let i = 1; i < s.length; i += 2) {
        const p = app(m, s[i], s[i + 1]);
        o.push(p[0], p[1]);
      }
      return o;
    });
  }
  function bboxOf(segs) {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      x = 0,
      y = 0,
      sx = 0,
      sy = 0;
    const point = (px, py) => {
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
    };
    const extrema = (p0, p1, p2, p3) => {
      const a = -p0 + 3 * p1 - 3 * p2 + p3,
        b = 2 * (p0 - 2 * p1 + p2),
        c = p1 - p0,
        out = [];
      const roots = [];
      if (Math.abs(a) < 1e-12) {
        if (Math.abs(b) > 1e-12) roots.push(-c / b);
      } else {
        const d = b * b - 4 * a * c;
        if (d >= 0) {
          const q = Math.sqrt(d);
          roots.push((-b + q) / (2 * a), (-b - q) / (2 * a));
        }
      }
      for (const t of roots)
        if (t > 0 && t < 1) {
          const u = 1 - t;
          out.push(
            u * u * u * p0 +
              3 * u * u * t * p1 +
              3 * u * t * t * p2 +
              t * t * t * p3,
          );
        }
      return out;
    };
    for (const s of segs) {
      if (s[0] === "M") {
        x = sx = s[1];
        y = sy = s[2];
        point(x, y);
      } else if (s[0] === "L") {
        x = s[1];
        y = s[2];
        point(x, y);
      } else if (s[0] === "C") {
        point(s[5], s[6]);
        extrema(x, s[1], s[3], s[5]).forEach((v) => point(v, y));
        extrema(y, s[2], s[4], s[6]).forEach((v) => point(x, v));
        x = s[5];
        y = s[6];
      } else if (s[0] === "Z") {
        x = sx;
        y = sy;
      }
    }
    return { x0, y0, x1, y1 };
  }
  function psPath(segs) {
    const o = ["newpath"];
    for (const s of segs) {
      if (s[0] === "M")
        o.push(artboardNumber(s[1]) + " " + artboardNumber(s[2]) + " moveto");
      else if (s[0] === "L")
        o.push(artboardNumber(s[1]) + " " + artboardNumber(s[2]) + " lineto");
      else if (s[0] === "C")
        o.push(s.slice(1).map(artboardNumber).join(" ") + " curveto");
      else o.push("closepath");
    }
    return o.join("\n");
  }
  const polySegs = (pts) => [
    ["M", pts[0][0], pts[0][1]],
    ...pts.slice(1).map((p) => ["L", p[0], p[1]]),
    ["Z"],
  ];

  /* ============================================================
   CSS / style handling (own resolver, so the SVG can never leak styles into this page)
   ============================================================ */
  const INHERIT = [
    "fill",
    "fill-opacity",
    "fill-rule",
    "stroke",
    "stroke-width",
    "stroke-opacity",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "color",
    "visibility",
    "clip-rule",
  ];
  const NONINH = [
    "opacity",
    "display",
    "clip-path",
    "stop-color",
    "stop-opacity",
    "mask",
    "mask-type",
    "filter",
    "background",
    "background-color",
    "x",
    "y",
    "width",
    "height",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x1",
    "y1",
    "x2",
    "y2",
  ];
  const PROPS = INHERIT.concat(NONINH);

  function parseDecls(str) {
    const o = {};
    str.split(";").forEach((d) => {
      const i = d.indexOf(":");
      if (i < 0) return;
      const p = d.slice(0, i).trim().toLowerCase();
      const v = d
        .slice(i + 1)
        .replace(/!important/i, "")
        .trim();
      if (p && v) o[p] = v;
    });
    return o;
  }
  function specificity(sel) {
    return (
      (sel.match(/#/g) || []).length * 100 +
      (sel.match(/\.|\[|:/g) || []).length * 10 +
      (sel.match(/(^|[\s>+~])[a-zA-Z]/g) || []).length
    );
  }
  function svgLength(s) {
    if (s === null || s === undefined || s === "") return null;
    const m =
      /^\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(
        s,
      );
    if (!m || m[2] === "%") return null;
    const v = parseFloat(m[1]);
    const u = {
      "": 1,
      px: 1,
      pt: 1,
      pc: 12,
      mm: 72 / 25.4,
      cm: 72 / 2.54,
      in: 72,
      q: 72 / 101.6,
    }[m[2].toLowerCase()];
    const r = u === undefined ? v : v * u;
    return Number.isFinite(r) ? r : null;
  }
  function lenPt(s) {
    const value = svgLength(s);
    return value !== null && value > 0 ? value : null;
  }
  function geometryValue(e, n, axis, d, viewport, style) {
    const raw = style?.[n] ?? e.getAttribute(n);
    if (raw === null || raw === undefined || raw === "") return d;
    const value = svgLength(raw);
    if (value !== null) return value;
    if (!String(raw).trim().endsWith("%")) return d;
    const percent = parseFloat(raw);
    if (!Number.isFinite(percent)) return d;
    const base =
      axis === "x"
        ? viewport[2]
        : axis === "y"
          ? viewport[3]
          : Math.hypot(viewport[2], viewport[3]) / Math.SQRT2;
    return (percent * base) / 100;
  }
  function opacityValue(value, fallback = 1) {
    if (value === undefined || value === null || value === "") return fallback;
    const n = parseFloat(value);
    return Number.isFinite(n)
      ? clamp01(String(value).trim().endsWith("%") ? n / 100 : n)
      : fallback;
  }

  /* ============================================================
   SVG -> EPS
   ============================================================ */
  function parseSvgText(text, sanitize = true) {
    text = String(text || "").replace(/^\uFEFF/, "");
    let doc = new DOMParser().parseFromString(text, "image/svg+xml");
    if (doc.querySelector("parsererror")) {
      doc = new DOMParser().parseFromString(
        text.replace(/&nbsp;/g, "&#160;"),
        "image/svg+xml",
      );
      if (doc.querySelector("parsererror"))
        throw new Error("This file is not valid SVG/XML.");
    }
    if (doc.documentElement.localName !== "svg")
      throw new Error("No <svg> root element found.");
    if (!sanitize) return doc;
    doc.querySelectorAll("script, foreignObject").forEach((e) => e.remove());
    doc.querySelectorAll("*").forEach((e) => {
      [...e.attributes].forEach((a) => {
        if (
          /^on/i.test(a.name) ||
          ((a.localName === "href" || a.name === "src") &&
            !/^(#|data:image\/)/i.test(a.value.trim()))
        )
          e.removeAttributeNode(a);
        else if (a.localName === "style")
          e.setAttribute(
            a.name,
            a.value.replace(
              /url\(\s*['"]?(?!#|data:image\/)[^)'"\s]+['"]?\s*\)/gi,
              "none",
            ),
          );
      });
    });
    doc.querySelectorAll("style").forEach((e) => {
      e.textContent = e.textContent
        .replace(/@import[^;]*;?/gi, "")
        .replace(
          /url\(\s*['"]?(?!#|data:image\/)[^)'"\s]+['"]?\s*\)/gi,
          "none",
        );
    });
    return doc;
  }

  function styleReader(doc) {
    const rules = [];
    let css = "";
    doc.querySelectorAll("style").forEach((s) => {
      css += s.textContent + "\n";
    });
    css = css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@import[^;]*;/g, "")
      .replace(/@[^{;]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const rre = /([^{}]+)\{([^}]*)\}/g;
    let mm;
    while ((mm = rre.exec(css))) {
      const decl = parseDecls(mm[2]);
      mm[1].split(",").forEach((sel) => {
        sel = sel.trim();
        if (sel)
          rules.push({
            sel,
            decl,
            spec: specificity(sel),
            order: rules.length,
          });
      });
    }
    rules.sort((a, b) => a.spec - b.spec || a.order - b.order);
    return (e) => {
      const s = {};
      for (const p of PROPS) {
        const v = e.getAttribute(p);
        if (v !== null) s[p] = v.trim();
      }
      for (const r of rules) {
        try {
          if (e.matches(r.sel)) Object.assign(s, r.decl);
        } catch (_) {}
      }
      const st = e.getAttribute("style");
      if (st) Object.assign(s, parseDecls(st));
      return s;
    };
  }

  function parseViewBox(raw) {
    if (!raw) return null;
    const token = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
    const values = [];
    let end = 0,
      match;
    while ((match = token.exec(raw))) {
      const gap = raw.slice(end, match.index);
      if (gap && !/^[\s,]+$/.test(gap)) return null;
      if (!gap && end && !/^[+-]/.test(match[0])) return null;
      values.push(Number(match[0]));
      end = token.lastIndex;
    }
    if (raw.slice(end).trim() && !/^[\s,]+$/.test(raw.slice(end))) return null;
    return values.length === 4 &&
      values.every(Number.isFinite) &&
      values[2] > 0 &&
      values[3] > 0
      ? values
      : null;
  }

  const BACKGROUND_SKIP = new Set([
    "defs",
    "clipPath",
    "mask",
    "symbol",
    "linearGradient",
    "radialGradient",
    "pattern",
    "style",
    "title",
    "desc",
    "metadata",
    "marker",
    "filter",
    "script",
    "foreignObject",
  ]);
  const BACKGROUND_DRAWABLE = new Set([
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "text",
    "image",
    "use",
    "switch",
  ]);
  const BACKGROUND_INHERIT = [
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "color",
  ];

  // The first visible, painted rectangle is the only artwork allowed to define
  // a missing canvas. Never union later/overflowing artwork into the artboard.
  function findArtboardRect(root, ownStyle, viewport, cover = null) {
    const isAxisAligned = (m) =>
      (Math.abs(m[1]) < 1e-8 && Math.abs(m[2]) < 1e-8) ||
      (Math.abs(m[0]) < 1e-8 && Math.abs(m[3]) < 1e-8);
    function visit(e, inherited, parent, depth = 0) {
      if (depth > 30 || BACKGROUND_SKIP.has(e.localName)) return undefined;
      const own = ownStyle(e);
      if (
        own.display === "none" ||
        own.visibility === "hidden" ||
        own.visibility === "collapse"
      )
        return undefined;
      const state = { ...inherited };
      for (const key of BACKGROUND_INHERIT)
        if (own[key] !== undefined && own[key] !== "inherit")
          state[key] = own[key];
      state.opacity = (inherited.opacity ?? 1) * opacityValue(own.opacity);
      if (state.opacity <= 0) return undefined;
      const m = mul(parent, parseTransform(e.getAttribute("transform")));
      if (["g", "a", "svg"].includes(e.localName)) {
        if (
          (own["clip-path"] && own["clip-path"] !== "none") ||
          (own.mask && own.mask !== "none")
        )
          return undefined;
        const container =
          e.localName === "svg" && e !== root
            ? mul(m, [
                1,
                0,
                0,
                1,
                geometryValue(e, "x", "x", 0, viewport, own),
                geometryValue(e, "y", "y", 0, viewport, own),
              ])
            : m;
        for (const child of e.children) {
          const found = visit(child, state, container, depth + 1);
          if (found !== undefined) return found;
        }
        return undefined;
      }
      if (!BACKGROUND_DRAWABLE.has(e.localName)) return undefined;
      if (
        e.localName !== "rect" ||
        (own["clip-path"] && own["clip-path"] !== "none") ||
        (own.mask && own.mask !== "none") ||
        !isAxisAligned(m)
      )
        return null;
      const x = geometryValue(e, "x", "x", 0, viewport, own),
        y = geometryValue(e, "y", "y", 0, viewport, own),
        w = geometryValue(e, "width", "x", 0, viewport, own),
        h = geometryValue(e, "height", "y", 0, viewport, own);
      if (w <= 0 || h <= 0) return null;
      const points = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ].map(([px, py]) => app(m, px, py));
      const x0 = Math.min(...points.map((p) => p[0])),
        y0 = Math.min(...points.map((p) => p[1])),
        x1 = Math.max(...points.map((p) => p[0])),
        y1 = Math.max(...points.map((p) => p[1]));
      if (x1 <= x0 || y1 <= y0) return null;
      if (
        cover &&
        (x0 > cover[0] + 1e-6 ||
          y0 > cover[1] + 1e-6 ||
          x1 < cover[0] + cover[2] - 1e-6 ||
          y1 < cover[1] + cover[3] - 1e-6)
      )
        return null;
      const fill = state.fill === undefined ? "black" : state.fill;
      const color =
        fill.toLowerCase() === "currentcolor" ? state.color || "black" : fill;
      const direct = parseColor(color);
      const alpha = clamp01(
        (direct?.a ?? 1) * opacityValue(state["fill-opacity"]) * state.opacity,
      );
      const stroke = state.stroke || "none",
        strokeColor =
          stroke.toLowerCase() === "currentcolor"
            ? state.color || "black"
            : stroke,
        strokePaint = parseColor(strokeColor),
        strokeWidth = parseFloat(state["stroke-width"]),
        strokeAlpha = Number.isFinite(strokeWidth) && strokeWidth <= 0
          ? 0
          : clamp01(
              (strokePaint?.a ?? (/^url\(/i.test(strokeColor) ? 1 : 0)) *
                opacityValue(state["stroke-opacity"]) *
                state.opacity,
            );
      const candidate = {
        element: e,
        bounds: [x0, y0, x1 - x0, y1 - y0],
        fill,
        state,
      };
      if (fill.toLowerCase() === "none" || (!direct && !/^url\(/i.test(color)))
        return strokeAlpha > 0 ? candidate : null;
      if (alpha <= 0) return strokeAlpha > 0 ? candidate : undefined;
      return candidate;
    }
    const rootStyle = ownStyle(root),
      inherited = {};
    for (const key of BACKGROUND_INHERIT)
      if (rootStyle[key] !== undefined && rootStyle[key] !== "inherit")
        inherited[key] = rootStyle[key];
    inherited.opacity = opacityValue(rootStyle.opacity);
    for (const child of root.children) {
      const found = visit(child, inherited, IDM);
      if (found !== undefined) return found;
    }
    return null;
  }

  function svgArtboard(root, ownStyle) {
    const viewBox = parseViewBox(root.getAttribute("viewBox"));
    if (viewBox) return { vb: viewBox, source: "viewBox" };
    const style = ownStyle(root),
      width = lenPt(style.width) || lenPt(root.getAttribute("width")),
      height = lenPt(style.height) || lenPt(root.getAttribute("height"));
    if (width && height)
      return { vb: [0, 0, width, height], source: "dimensions" };
    const rect = findArtboardRect(
      root,
      ownStyle,
      [0, 0, width || 300, height || 150],
    );
    if (rect) {
      const [x, y, w, h] = rect.bounds;
      return {
        vb: [width ? 0 : x, height ? 0 : y, width || w, height || h],
        source: width || height ? "dimensions/background" : "background",
      };
    }
    if (width)
      return { vb: [0, 0, width, width / 2], source: "dimensions/default" };
    if (height)
      return { vb: [0, 0, height * 2, height], source: "dimensions/default" };
    return { vb: [0, 0, 300, 150], source: "default" };
  }

  function inspectSvg(text) {
    const doc = parseSvgText(text),
      root = doc.documentElement,
      { vb, source } = svgArtboard(root, styleReader(doc));
    const shapes = [
      ...root.querySelectorAll(
        "path, rect, circle, ellipse, line, polyline, polygon",
      ),
    ].filter(
      (e) => !e.closest("defs, clipPath, mask, symbol, marker, pattern"),
    ).length;
    return {
      width: vb[2],
      height: vb[3],
      vb,
      artboard: vb.slice(),
      artboardSource: source,
      shapes,
      gradients: root.querySelectorAll("linearGradient, radialGradient").length,
      clips: root.querySelectorAll("clipPath").length,
      masks: root.querySelectorAll("mask").length,
      text: !!root.querySelector("text"),
      images: !!root.querySelector("image"),
    };
  }

  function svgNode(doc, name) {
    return doc.documentElement.namespaceURI
      ? doc.createElementNS(doc.documentElement.namespaceURI, name)
      : doc.createElement(name);
  }
  function svgString(doc) {
    if (!doc.documentElement.getAttribute("xmlns"))
      doc.documentElement.setAttribute("xmlns", SVG_NS);
    return new XMLSerializer().serializeToString(doc.documentElement);
  }
  function maskOptions(options = {}, vb = [0, 0, 300, 150]) {
    const number = (v, fallback) =>
      v !== null && v !== "" && Number.isFinite(Number(v))
        ? Number(v)
        : fallback;
    const width = Math.max(1, number(options.width, vb[2] * 0.8));
    const height = Math.max(1, number(options.height, vb[3] * 0.8));
    const shape = ["rectangle", "ellipse", "rounded"].includes(options.shape)
      ? options.shape
      : "ellipse";
    return {
      shape,
      x: number(options.x, vb[0] + (vb[2] - width) / 2),
      y: number(options.y, vb[1] + (vb[3] - height) / 2),
      width,
      height,
      radius: Math.max(
        0,
        Math.min(
          Math.min(width, height) / 2,
          number(options.radius, Math.min(width, height) * 0.16),
        ),
      ),
      invert: !!options.invert,
    };
  }
  function getClippingMask(text, vbOverride) {
    const doc = parseSvgText(text, false);
    const clip = doc.querySelector(`clipPath[${MASK_MARKER}="clip"]`);
    const group = doc.querySelector(`g[${MASK_MARKER}="content"]`);
    if (!clip || !group) return null;
    const vb = vbOverride || inspectSvg(text).vb;
    const read = (name) => clip.getAttribute("data-vectorforge-" + name);
    const options = maskOptions(
      {
        shape: read("shape"),
        x: read("x"),
        y: read("y"),
        width: read("width"),
        height: read("height"),
        radius: read("radius"),
        invert: read("invert") === "true",
      },
      vb,
    );
    return { ...options, id: clip.getAttribute("id") };
  }
  function maskSegments(options) {
    if (options.shape === "ellipse")
      return ellipseSegs(
        options.x + options.width / 2,
        options.y + options.height / 2,
        options.width / 2,
        options.height / 2,
      );
    return rectSegs(
      options.x,
      options.y,
      options.width,
      options.height,
      options.shape === "rounded" ? options.radius : 0,
      options.shape === "rounded" ? options.radius : 0,
    );
  }
  function svgPath(segs) {
    return segs
      .map((s) => {
        if (s[0] === "M" || s[0] === "L")
          return s[0] + s.slice(1).map(f3).join(" ");
        if (s[0] === "C") return "C" + s.slice(1).map(f3).join(" ");
        return "Z";
      })
      .join(" ");
  }
  function uniqueMaskId(doc) {
    const ids = new Set(
      [...doc.querySelectorAll("[id]")].map((e) => e.getAttribute("id")),
    );
    let id = "vectorforge-clipping-mask",
      n = 2;
    while (ids.has(id)) id = "vectorforge-clipping-mask-" + n++;
    return id;
  }
  function applyClippingMask(text, options = {}, vbOverride) {
    const doc = parseSvgText(text, false),
      root = doc.documentElement;
    const vb = vbOverride || inspectSvg(text).vb,
      value = maskOptions(options, vb);
    let clip = doc.querySelector(`clipPath[${MASK_MARKER}="clip"]`);
    let group = doc.querySelector(`g[${MASK_MARKER}="content"]`);
    if (clip && !group) {
      clip.remove();
      clip = null;
    }
    if (!clip) {
      let defs = [...root.children].find((e) => e.localName === "defs");
      if (!defs) {
        defs = svgNode(doc, "defs");
        defs.setAttribute("data-vectorforge-mask-defs", "true");
        root.prepend(defs);
      }
      clip = svgNode(doc, "clipPath");
      clip.setAttribute("id", uniqueMaskId(doc));
      clip.setAttribute(MASK_MARKER, "clip");
      defs.append(clip);
    }
    if (!clip.getAttribute("id")) clip.setAttribute("id", uniqueMaskId(doc));
    clip.setAttribute("clipPathUnits", "userSpaceOnUse");
    for (const key of [
      "shape",
      "x",
      "y",
      "width",
      "height",
      "radius",
      "invert",
    ])
      clip.setAttribute("data-vectorforge-" + key, String(value[key]));
    clip.replaceChildren();
    if (value.invert) {
      const path = svgNode(doc, "path");
      path.setAttribute(
        "d",
        svgPath(
          rectSegs(vb[0], vb[1], vb[2], vb[3], 0, 0).concat(
            maskSegments(value),
          ),
        ),
      );
      path.setAttribute("clip-rule", "evenodd");
      path.setAttribute("fill-rule", "evenodd");
      clip.append(path);
    } else if (value.shape === "ellipse") {
      const ellipse = svgNode(doc, "ellipse");
      ellipse.setAttribute("cx", value.x + value.width / 2);
      ellipse.setAttribute("cy", value.y + value.height / 2);
      ellipse.setAttribute("rx", value.width / 2);
      ellipse.setAttribute("ry", value.height / 2);
      clip.append(ellipse);
    } else {
      const rect = svgNode(doc, "rect");
      rect.setAttribute("x", value.x);
      rect.setAttribute("y", value.y);
      rect.setAttribute("width", value.width);
      rect.setAttribute("height", value.height);
      if (value.shape === "rounded") {
        rect.setAttribute("rx", value.radius);
        rect.setAttribute("ry", value.radius);
      }
      clip.append(rect);
    }
    if (!group) {
      group = svgNode(doc, "g");
      group.setAttribute(MASK_MARKER, "content");
      const definitions = new Set([
        "defs",
        "title",
        "desc",
        "metadata",
        "style",
        "script",
        "symbol",
        "clipPath",
        "mask",
        "linearGradient",
        "radialGradient",
        "pattern",
        "marker",
        "filter",
      ]);
      [...root.childNodes].forEach((node) => {
        if (node.nodeType === 1 && !definitions.has(node.localName))
          group.append(node);
        else if (node.nodeType === 3 && node.textContent.trim())
          group.append(node);
      });
      root.append(group);
    }
    group.setAttribute("clip-path", `url(#${clip.getAttribute("id")})`);
    return svgString(doc);
  }
  function removeClippingMask(text) {
    const doc = parseSvgText(text, false),
      group = doc.querySelector(`g[${MASK_MARKER}="content"]`),
      clip = doc.querySelector(`clipPath[${MASK_MARKER}="clip"]`);
    if (!group && !clip) return text;
    if (group) {
      [...group.childNodes].forEach((node) => group.before(node));
      group.remove();
    }
    if (clip) {
      const defs = clip.parentElement;
      clip.remove();
      if (
        defs?.getAttribute("data-vectorforge-mask-defs") === "true" &&
        !defs.children.length
      )
        defs.remove();
    }
    return svgString(doc);
  }

  function convertSvg(text, name, opts = {}) {
    const doc = parseSvgText(text);
    const root = doc.documentElement;
    const warn = new Set();
    const stats = { shapes: 0, gradients: 0, clips: 0, masks: 0 };
    let flattenBase = { r: 255, g: 255, b: 255 },
      epsBackground = null,
      rectBackground = null;

    /* --- artboard: the SVG viewport, not the union of painted paths --- */
    const ownStyle = styleReader(doc),
      { vb, source: artboardSource } = svgArtboard(root, ownStyle);
    const target = Number(opts.targetLong),
      scale =
        Number.isFinite(target) && target > 0
          ? target / Math.max(vb[2], vb[3])
          : 1;
    const artboard = [vb[0], vb[1], vb[2] * scale, vb[3] * scale],
      [X, Y, W, H] = artboard;
    // Keep the SVG origin in the EPS bounds, but flip y within that artboard.
    const BASE = [
      scale,
      0,
      0,
      -scale,
      X - vb[0] * scale,
      Y + H + vb[1] * scale,
    ];

    /* --- id map --- */
    const ids = {};
    doc.querySelectorAll("[id]").forEach((e) => {
      ids[e.getAttribute("id")] = e;
    });
    const hrefOf = (e) =>
      e.getAttribute("href") ||
      e.getAttributeNS(XLINK, "href") ||
      e.getAttribute("xlink:href") ||
      "";
    const urlId = (v) => {
      const m = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/.exec(v || "");
      return m ? m[1] : null;
    };
    const geomAttr = (e, n, axis, d = 0, viewport = vb) =>
      geometryValue(e, n, axis, d, viewport, ownStyle(e));

    /* --- gradients --- */
    function readGradient(g) {
      const chain = [];
      let cur = g,
        guard = 0;
      while (cur && guard++ < 10) {
        chain.push(cur);
        const h = hrefOf(cur);
        cur = h && h[0] === "#" ? ids[h.slice(1)] : null;
      }
      const attr = (n) => {
        for (const e of chain) if (e.hasAttribute(n)) return e.getAttribute(n);
        return null;
      };
      let stopEls = null;
      for (const e of chain) {
        const ss = [...e.children].filter((c) => c.localName === "stop");
        if (ss.length) {
          stopEls = ss;
          break;
        }
      }
      if (!stopEls) return null;
      let last = 0;
      const stops = stopEls.map((se) => {
        const st = ownStyle(se);
        let o = se.getAttribute("offset") || "0";
        o = o.trim().endsWith("%") ? parseFloat(o) / 100 : parseFloat(o);
        o = clamp01(isNaN(o) ? 0 : o);
        o = Math.max(last, o);
        last = o;
        const c = parseColor(st["stop-color"] || "black") || {
          r: 0,
          g: 0,
          b: 0,
          a: 1,
        };
        const so = opacityValue(st["stop-opacity"]);
        return {
          o,
          r: c.r,
          g: c.g,
          b: c.b,
          a: so * (c.a === undefined ? 1 : c.a),
        };
      });
      const units = attr("gradientUnits") || "objectBoundingBox";
      const usou = units === "userSpaceOnUse";
      const L = (n, def, base) => {
        const v = attr(n);
        if (v === null) return def * (usou ? base : 1);
        const p = v.trim();
        if (p.endsWith("%")) return (parseFloat(p) / 100) * (usou ? base : 1);
        const x = parseFloat(p);
        return isNaN(x) ? def * (usou ? base : 1) : x;
      };
      const sm = attr("spreadMethod");
      if (sm && sm !== "pad")
        warn.add(
          'Gradient spread modes (reflect/repeat) are treated as "pad".',
        );
      const gr = {
        type: g.localName,
        stops,
        units,
        gt: parseTransform(attr("gradientTransform")),
      };
      if (g.localName === "linearGradient") {
        gr.x1 = L("x1", 0, vb[2]);
        gr.y1 = L("y1", 0, vb[3]);
        gr.x2 = L("x2", 1, vb[2]);
        gr.y2 = L("y2", 0, vb[3]);
      } else {
        gr.cx = L("cx", 0.5, vb[2]);
        gr.cy = L("cy", 0.5, vb[3]);
        gr.r = L("r", 0.5, Math.sqrt((vb[2] ** 2 + vb[3] ** 2) / 2));
      }
      return gr;
    }
    function colorAt(stops, t) {
      if (t <= stops[0].o) return stops[0];
      const last = stops[stops.length - 1];
      if (t >= last.o) return last;
      for (let i = 1; i < stops.length; i++) {
        if (t <= stops[i].o) {
          const a = stops[i - 1],
            b = stops[i],
            d = b.o - a.o,
            u = d <= 0 ? 1 : (t - a.o) / d;
          return {
            r: a.r + (b.r - a.r) * u,
            g: a.g + (b.g - a.g) * u,
            b: a.b + (b.b - a.b) * u,
            a: a.a + (b.a - a.a) * u,
          };
        }
      }
      return last;
    }

    /* --- output helpers --- */
    const out = [];
    const emit = (l) => out.push(l);
    const flatten = (c, a, base = flattenBase) => blend(c, a, base);
    const transparencyWarning = (base = flattenBase) =>
      warn.add(
        base.r === 255 && base.g === 255 && base.b === 255
          ? "Transparency was flattened (blended onto white) — plain EPS has no opacity."
          : "Transparency was flattened (blended onto the EPS background) — plain EPS has no opacity.",
      );
    const setColor = (c) => {
      if (opts.cmyk) {
        const q = toCMYK(c.r, c.g, c.b);
        return q.map(f4).join(" ") + " setcmykcolor";
      }
      return (
        f4(c.r / 255) +
        " " +
        f4(c.g / 255) +
        " " +
        f4(c.b / 255) +
        " setrgbcolor"
      );
    };
    function resolvePaint(v, inh) {
      v = (v || "").trim();
      if (!v || v === "none") return null;
      const um = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$/.exec(v);
      if (um) {
        const g = ids[um[1]];
        if (
          g &&
          (g.localName === "linearGradient" || g.localName === "radialGradient")
        ) {
          const gr = readGradient(g);
          if (gr)
            return gr.stops.length === 1
              ? {
                  c: {
                    r: gr.stops[0].r,
                    g: gr.stops[0].g,
                    b: gr.stops[0].b,
                    a: gr.stops[0].a,
                  },
                }
              : { grad: gr };
        } else if (g && g.localName === "pattern")
          warn.add("Pattern fills are not supported and were skipped.");
        return um[2] ? resolvePaint(um[2], inh) : null;
      }
      if (v.toLowerCase() === "currentcolor") v = inh.color || "black";
      const c = parseColor(v);
      return c ? { c } : null;
    }
    function solidBackground(value, style = {}) {
      if (
        !value ||
        value === "none" ||
        value === "initial" ||
        value === "unset"
      )
        return null;
      let raw = String(value).trim();
      if (raw.toLowerCase() === "currentcolor") raw = style.color || "black";
      const direct = parseColor(raw);
      if (direct) return direct;
      let stripped = "",
        image = false;
      for (let i = 0; i < raw.length; ) {
        const m =
          /^(?:url|(?:repeating-)?(?:linear|radial|conic)-gradient)\s*\(/i.exec(
            raw.slice(i),
          );
        if (m) {
          image = true;
          let depth = 1,
            j = i + m[0].length;
          for (; j < raw.length && depth; j++) {
            if (raw[j] === "(") depth++;
            else if (raw[j] === ")") depth--;
          }
          i = j;
          stripped += " ";
        } else {
          stripped += raw[i++];
        }
      }
      if (image)
        warn.add(
          "SVG CSS background images/gradients are not exported to EPS; only a solid background color is preserved.",
        );
      const tokens =
        stripped.match(/(?:rgba?|hsla?)\([^)]*\)|#[\da-f]{3,8}\b|[a-z]+/gi) ||
        [];
      for (let i = tokens.length - 1; i >= 0; i--) {
        const token =
          tokens[i].toLowerCase() === "currentcolor"
            ? style.color || "black"
            : tokens[i];
        const c = parseColor(token);
        if (c) return c;
      }
      return null;
    }

    function emitGradient(gr, segsU, m, eo, alpha) {
      const bb = bboxOf(segsU),
        bw = bb.x1 - bb.x0,
        bh = bb.y1 - bb.y0;
      const col = (t) => {
        const c = colorAt(gr.stops, t);
        return flatten(c, clamp01(c.a * alpha));
      };
      const dev = xformSegs(segsU, m);
      let G;
      if (gr.units === "objectBoundingBox") {
        if (bw <= 0 || bh <= 0) return;
        G = mul([bw, 0, 0, bh, bb.x0, bb.y0], gr.gt);
      } else G = gr.gt;
      const Gi = inv(G);
      const solid = (t) => {
        emit(setColor(col(t)));
        emit(psPath(dev));
        emit(eo ? "eofill" : "fill");
      };
      if (!Gi) {
        solid(1);
        return;
      }
      const T = mul(m, G);
      const corners = [
        [bb.x0, bb.y0],
        [bb.x1, bb.y0],
        [bb.x1, bb.y1],
        [bb.x0, bb.y1],
      ].map((p) => app(Gi, p[0], p[1]));
      stats.gradients++;
      const poly = (pts, c) => {
        emit(setColor(c));
        emit(psPath(xformSegs(polySegs(pts), T)) + "\nfill");
      };
      const circ = (cx, cy, r, c) => {
        emit(setColor(c));
        emit(psPath(xformSegs(ellipseSegs(cx, cy, r, r), T)) + "\nfill");
      };
      let body = [];
      const N = GSTEPS;
      if (gr.type === "linearGradient") {
        const vx = gr.x2 - gr.x1,
          vy = gr.y2 - gr.y1,
          L2 = vx * vx + vy * vy;
        if (!L2) {
          solid(1);
          return;
        }
        const tv = (p) => ((p[0] - gr.x1) * vx + (p[1] - gr.y1) * vy) / L2;
        const ts = corners.map(tv);
        const tmin = Math.min(...ts) - 0.001,
          tmax = Math.max(...ts) + 0.001;
        const rmax = Math.max(
          ...corners.map((p) => Math.hypot(p[0] - gr.x1, p[1] - gr.y1)),
        );
        const vl = Math.sqrt(L2),
          nx = -vy / vl,
          ny = vx / vl,
          E = rmax * 2 + 1;
        const bands = [];
        if (tmin < 0) bands.push({ t0: tmin, c: col(0) });
        for (let i = 0; i < N; i++)
          bands.push({ t0: i / N, c: col((i + 0.5) / N) });
        if (tmax > 1) bands.push({ t0: 1, c: col(1) });
        const tEnd = Math.max(tmax, 1);
        let started = false;
        emit("gsave");
        emit(psPath(dev));
        emit(eo ? "eoclip" : "clip");
        emit("newpath");
        bands.forEach((b, i) => {
          const t1 = i + 1 < bands.length ? bands[i + 1].t0 : tEnd;
          if (t1 < tmin) return;
          if (b.t0 > tmax) return;
          const t0 = started ? b.t0 : Math.min(b.t0, tmin);
          started = true;
          const q = (t) => [gr.x1 + t * vx, gr.y1 + t * vy];
          const a = q(t0),
            z = q(tEnd);
          poly(
            [
              [a[0] + nx * E, a[1] + ny * E],
              [z[0] + nx * E, z[1] + ny * E],
              [z[0] - nx * E, z[1] - ny * E],
              [a[0] - nx * E, a[1] - ny * E],
            ],
            b.c,
          );
        });
        emit("grestore");
      } else {
        if (gr.r <= 0) {
          solid(1);
          return;
        }
        const tmax =
          Math.max(
            ...corners.map((p) => Math.hypot(p[0] - gr.cx, p[1] - gr.cy)),
          ) / gr.r;
        emit("gsave");
        emit(psPath(dev));
        emit(eo ? "eoclip" : "clip");
        emit("newpath");
        if (tmax > 1) circ(gr.cx, gr.cy, gr.r * tmax * 1.002, col(1));
        const iMax = Math.min(N - 1, Math.ceil(Math.min(tmax, 1) * N) - 1);
        for (let i = iMax; i >= 0; i--)
          circ(gr.cx, gr.cy, (gr.r * (i + 1)) / N, col((i + 0.5) / N));
        emit("grestore");
      }
    }

    function shapeSegs(e, tag, viewport = vb) {
      switch (tag) {
        case "path":
          return parsePathData(e.getAttribute("d") || "");
        case "rect": {
          const x = geomAttr(e, "x", "x", 0, viewport),
            y = geomAttr(e, "y", "y", 0, viewport),
            w = geomAttr(e, "width", "x", 0, viewport),
            h = geomAttr(e, "height", "y", 0, viewport);
          if (w <= 0 || h <= 0) return null;
          let rx = e.hasAttribute("rx")
              ? geomAttr(e, "rx", "x", 0, viewport)
              : null,
            ry = e.hasAttribute("ry")
              ? geomAttr(e, "ry", "y", 0, viewport)
              : null;
          if (rx === null && ry === null) rx = ry = 0;
          else if (rx === null) rx = ry;
          else if (ry === null) ry = rx;
          return rectSegs(
            x,
            y,
            w,
            h,
            Math.min(Math.abs(rx), w / 2),
            Math.min(Math.abs(ry), h / 2),
          );
        }
        case "circle": {
          const r = geomAttr(e, "r", "r", 0, viewport);
          return r > 0
            ? ellipseSegs(
                geomAttr(e, "cx", "x", 0, viewport),
                geomAttr(e, "cy", "y", 0, viewport),
                r,
                r,
              )
            : null;
        }
        case "ellipse": {
          const rx = geomAttr(e, "rx", "x", 0, viewport),
            ry = geomAttr(e, "ry", "y", 0, viewport);
          return rx > 0 && ry > 0
            ? ellipseSegs(
                geomAttr(e, "cx", "x", 0, viewport),
                geomAttr(e, "cy", "y", 0, viewport),
                rx,
                ry,
              )
            : null;
        }
        case "line":
          return [
            [
              "M",
              geomAttr(e, "x1", "x", 0, viewport),
              geomAttr(e, "y1", "y", 0, viewport),
            ],
            [
              "L",
              geomAttr(e, "x2", "x", 0, viewport),
              geomAttr(e, "y2", "y", 0, viewport),
            ],
          ];
        case "polyline":
        case "polygon": {
          const p = (e.getAttribute("points") || "")
            .trim()
            .split(/[\s,]+/)
            .map(Number)
            .filter((v) => !isNaN(v));
          if (p.length < 4) return null;
          const s = [["M", p[0], p[1]]];
          for (let i = 2; i + 1 < p.length; i += 2)
            s.push(["L", p[i], p[i + 1]]);
          if (tag === "polygon") s.push(["Z"]);
          return s;
        }
      }
      return null;
    }

    function findRectBackground() {
      const rect = findArtboardRect(root, ownStyle, vb, vb);
      if (!rect) return null;
      const paint = resolvePaint(rect.fill, rect.state);
      if (!paint?.c) return null;
      const alpha = clamp01(
        (paint.c.a ?? 1) *
          opacityValue(rect.state["fill-opacity"]) *
          rect.state.opacity,
      );
      return alpha > 0
        ? {
            ...blend(paint.c, alpha),
            a: 1,
            source: "rect",
            element: rect.element,
          }
        : null;
    }

    function resolveEpsBackground() {
      const style = ownStyle(root);
      const css = solidBackground(
        style["background-color"] || style.background,
        style,
      );
      rectBackground = findRectBackground();
      const rawMode = String(opts.epsBackground ?? opts.background ?? "auto")
        .toLowerCase()
        .trim();
      const mode = rawMode === "none" ? "transparent" : rawMode;
      let chosen = null,
        emitColor = null;
      if (mode === "transparent") chosen = null;
      else if (mode === "auto" || mode === "svg" || mode === "match") {
        const cssColor =
          css && (css.a ?? 1) > 0 ? { ...css, source: "svg" } : null;
        chosen = rectBackground || cssColor;
        emitColor = cssColor;
      } else {
        const value =
          mode === "custom"
            ? (opts.epsColor ?? opts.backgroundColor)
            : mode === "black"
              ? "#000000"
              : mode === "white"
                ? "#ffffff"
                : mode;
        const c = parseColor(value);
        if (c && (c.a ?? 1) > 0) {
          chosen = { ...c, source: "setting" };
          emitColor = chosen;
        } else if (mode !== "custom" || value)
          warn.add(
            "The selected EPS background color was invalid and was ignored.",
          );
      }
      const effective = (c) =>
        c && (c.a ?? 1) < 1 ? { ...blend(c, c.a), a: 1, source: c.source } : c;
      if (
        (chosen && (chosen.a ?? 1) < 1) ||
        (emitColor && (emitColor.a ?? 1) < 1)
      )
        warn.add(
          "The EPS background transparency was flattened onto white — plain EPS has no opacity.",
        );
      chosen = effective(chosen);
      emitColor = effective(emitColor);
      if (rectBackground) flattenBase = rectBackground;
      else if (chosen) flattenBase = chosen;
      epsBackground = chosen;
      return emitColor;
    }

    function unionBounds(a, b) {
      if (!a) return b;
      if (!b) return a;
      return {
        x0: Math.min(a.x0, b.x0),
        y0: Math.min(a.y0, b.y0),
        x1: Math.max(a.x1, b.x1),
        y1: Math.max(a.y1, b.y1),
      };
    }
    function transformBounds(b, m) {
      if (!b) return null;
      const p = [
        [b.x0, b.y0],
        [b.x1, b.y0],
        [b.x1, b.y1],
        [b.x0, b.y1],
      ].map(([x, y]) => app(m, x, y));
      return {
        x0: Math.min(...p.map((v) => v[0])),
        y0: Math.min(...p.map((v) => v[1])),
        x1: Math.max(...p.map((v) => v[0])),
        y1: Math.max(...p.map((v) => v[1])),
      };
    }
    function elementBounds(e, seen = new Set()) {
      if (!e || seen.has(e) || ownStyle(e).display === "none") return null;
      seen.add(e);
      const tag = e.localName;
      if (
        [
          "defs",
          "clipPath",
          "mask",
          "linearGradient",
          "radialGradient",
          "pattern",
          "style",
          "title",
          "desc",
          "metadata",
          "marker",
          "filter",
          "script",
          "foreignObject",
        ].includes(tag)
      )
        return null;
      const shape = shapeSegs(e, tag);
      if (shape?.length) return bboxOf(shape);
      if (tag === "use") {
        const h = hrefOf(e),
          target = h[0] === "#" ? ids[h.slice(1)] : null;
        if (!target) return null;
        const b = elementBounds(target, new Set(seen));
        return transformBounds(
          b,
          mul(
            [1, 0, 0, 1, geomAttr(e, "x", "x"), geomAttr(e, "y", "y")],
            parseTransform(target.getAttribute("transform")),
          ),
        );
      }
      if (tag === "image") {
        const x = geomAttr(e, "x", "x"),
          y = geomAttr(e, "y", "y"),
          w = geomAttr(e, "width", "x"),
          h = geomAttr(e, "height", "y");
        return w > 0 && h > 0 ? { x0: x, y0: y, x1: x + w, y1: y + h } : null;
      }
      let bounds = null;
      for (const child of e.children) {
        const b = elementBounds(child, new Set(seen));
        if (b)
          bounds = unionBounds(
            bounds,
            transformBounds(b, parseTransform(child.getAttribute("transform"))),
          );
      }
      return bounds;
    }
    function bboxMatrix(b) {
      if (!b || b.x1 <= b.x0 || b.y1 <= b.y0) return null;
      return [b.x1 - b.x0, 0, 0, b.y1 - b.y0, b.x0, b.y0];
    }
    function collectClip(ce, m, bounds, mode = "clip") {
      const units =
        ce.getAttribute(
          mode === "mask" ? "maskContentUnits" : "clipPathUnits",
        ) || "userSpaceOnUse";
      let cm = m;
      if (units === "objectBoundingBox") {
        const bm = bboxMatrix(bounds);
        if (!bm) {
          warn.add(
            "An object-bounding-box clipping mask could not determine the artwork bounds and was ignored.",
          );
          return undefined;
        }
        cm = mul(cm, bm);
      }
      cm = mul(cm, parseTransform(ce.getAttribute("transform")));
      let region = null;
      if (
        mode === "mask" &&
        ["x", "y", "width", "height"].some((a) => ce.hasAttribute(a))
      ) {
        const regionUnits = ce.getAttribute("maskUnits") || "objectBoundingBox",
          object = regionUnits === "objectBoundingBox";
        const length = (attr, fallback, base) => {
          const raw = ce.getAttribute(attr);
          if (raw === null) return fallback;
          const value = parseFloat(raw);
          if (!Number.isFinite(value)) return fallback;
          if (raw.trim().endsWith("%"))
            return (value / 100) * (object ? 1 : base);
          return value;
        };
        const x = length("x", object ? -0.1 : vb[0] - vb[2] * 0.1, vb[2]);
        const y = length("y", object ? -0.1 : vb[1] - vb[3] * 0.1, vb[3]);
        const w = length("width", object ? 1.2 : vb[2] * 1.2, vb[2]);
        const h = length("height", object ? 1.2 : vb[3] * 1.2, vb[3]);
        if (w > 0 && h > 0) {
          const rm = object ? bboxMatrix(bounds) : IDM;
          if (rm) region = xformSegs(rectSegs(x, y, w, h, 0, 0), mul(m, rm));
        }
      }
      const viewport = units === "objectBoundingBox" ? [0, 0, 1, 1] : vb;
      const paths = [],
        hidden = [];
      let eo = false,
        unsupported = false;
      function visit(
        node,
        matrix,
        inheritedRule = "nonzero",
        inheritedOpacity = 1,
        inheritedFill = "black",
        depth = 0,
        seen = new Set(),
        inheritedFillOpacity = 1,
      ) {
        if (depth > 60 || seen.has(node)) return;
        seen = new Set(seen);
        seen.add(node);
        const own = ownStyle(node),
          tag = node.localName;
        if (
          own.display === "none" ||
          own.visibility === "hidden" ||
          own.visibility === "collapse"
        )
          return;
        let mm = mul(matrix, parseTransform(node.getAttribute("transform")));
        const rule = own["clip-rule"] || inheritedRule;
        const fill =
          own.fill && own.fill !== "inherit" ? own.fill : inheritedFill;
        const fillOpacity = opacityValue(
          own["fill-opacity"],
          inheritedFillOpacity,
        );
        let opacity = inheritedOpacity * opacityValue(own.opacity);
        if (tag === "use") {
          const h = hrefOf(node),
            target = h[0] === "#" ? ids[h.slice(1)] : null;
          if (target)
            visit(
              target,
              mul(mm, [
                1,
                0,
                0,
                1,
                geomAttr(node, "x", "x", 0, viewport),
                geomAttr(node, "y", "y", 0, viewport),
              ]),
              rule,
              opacity,
              fill,
              depth + 1,
              seen,
              fillOpacity,
            );
          return;
        }
        if (["g", "a", "symbol", "svg", "clipPath", "mask"].includes(tag)) {
          for (const child of node.children)
            visit(child, mm, rule, opacity, fill, depth + 1, seen, fillOpacity);
          return;
        }
        const shape = shapeSegs(node, tag, viewport);
        if (!shape?.length) return;
        if (own["clip-path"] && own["clip-path"] !== "none") {
          warn.add(
            "Nested clipping paths inside a clipping mask are not supported and were ignored.",
          );
        }
        if (rule === "evenodd") eo = true;
        const segs = xformSegs(shape, mm);
        if (mode === "clip") {
          paths.push(segs);
          return;
        }
        const type = (ownStyle(ce)["mask-type"] || "luminance")
          .trim()
          .toLowerCase();
        const stroke =
          own.stroke && own.stroke !== "none"
            ? resolvePaint(own.stroke, own)
            : null;
        if (stroke) {
          unsupported = true;
          return;
        }
        const paint = resolvePaint(fill, own);
        if (!paint || paint.grad) {
          if (fill !== "none") unsupported = true;
          return;
        }
        const alpha = clamp01((paint.c.a ?? 1) * fillOpacity * opacity);
        const luminance =
          (paint.c.r * 0.2126 + paint.c.g * 0.7152 + paint.c.b * 0.0722) / 255;
        const value = type === "alpha" ? alpha : luminance * alpha;
        if (value >= 0.99) paths.push(segs);
        else if (value <= 0.01) hidden.push(segs);
        else unsupported = true;
      }
      for (const child of ce.children)
        visit(
          child,
          cm,
          ownStyle(ce)["clip-rule"] || "nonzero",
          1,
          ownStyle(ce).fill || "black",
        );
      if (unsupported) {
        warn.add(
          "Complex SVG masks (soft opacity, gradients, or strokes) are not supported and were ignored.",
        );
        return undefined;
      }
      if (mode === "mask" && hidden.length && !paths.length)
        return { segs: [], eo: false, region };
      if (mode === "mask" && hidden.length) {
        const intersects = (a, b) =>
          a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
        const contains = (a, b) =>
          a.x0 <= b.x0 + 0.01 &&
          a.y0 <= b.y0 + 0.01 &&
          a.x1 >= b.x1 - 0.01 &&
          a.y1 >= b.y1 - 0.01;
        const revealBounds = paths.map(bboxOf),
          hideBounds = hidden.map(bboxOf);
        const overlapping =
          revealBounds.some((a, i) =>
            revealBounds.slice(i + 1).some((b) => intersects(a, b)),
          ) ||
          hideBounds.some((a, i) =>
            hideBounds.slice(i + 1).some((b) => intersects(a, b)),
          );
        const outside = hideBounds.some(
          (h) => !revealBounds.some((r) => contains(r, h)),
        );
        if (overlapping || outside) {
          warn.add(
            "Complex overlapping SVG masks are not supported and were ignored.",
          );
          return undefined;
        }
        eo = true;
      }
      return { segs: paths.concat(hidden).flat(), eo, region };
    }
    function buildClip(ce, m, bounds) {
      return collectClip(ce, m, bounds, "clip");
    }
    function buildMask(me, m, bounds) {
      return collectClip(me, m, bounds, "mask");
    }

    function drawShape(e, tag, inh, m, op) {
      const segsU = shapeSegs(e, tag);
      if (!segsU || !segsU.length) return;
      if (inh.visibility === "hidden" || inh.visibility === "collapse") return;
      const eo = (inh["fill-rule"] || "") === "evenodd";
      const fo = opacityValue(inh["fill-opacity"]) * op,
        so = opacityValue(inh["stroke-opacity"]) * op;
      const fillP =
        tag === "line"
          ? null
          : resolvePaint(inh.fill === undefined ? "black" : inh.fill, inh);
      const strokeP = resolvePaint(
        inh.stroke === undefined ? "none" : inh.stroke,
        inh,
      );
      const dev = xformSegs(segsU, m),
        shapeBase =
          rectBackground?.element === e
            ? { r: 255, g: 255, b: 255 }
            : flattenBase;
      stats.shapes++;
      let fillDone = false,
        fillSolidText = null;

      if (fillP && fillP.c) {
        const a = clamp01(fillP.c.a * fo);
        if (a > 0) {
          if (a < 1) transparencyWarning(shapeBase);
          fillSolidText = setColor(flatten(fillP.c, a, shapeBase));
        }
      } else if (fillP && fillP.grad) {
        if (fo < 1 || fillP.grad.stops.some((s) => s.a < 1))
          transparencyWarning();
        emitGradient(fillP.grad, segsU, m, eo, fo);
        fillDone = true;
      }

      // stroke
      let strokeText = null;
      if (strokeP) {
        let sc = strokeP.c;
        if (strokeP.grad) {
          sc = colorAt(strokeP.grad.stops, 0.5);
          warn.add("Gradient strokes were converted to a single solid colour.");
        }
        const a = clamp01(sc.a * so);
        let w = parseFloat(inh["stroke-width"]);
        if (isNaN(w)) w = 1;
        const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
        w *= scale;
        if (a > 0 && w > 0) {
          if (a < 1) transparencyWarning(shapeBase);
          const cap =
            { butt: 0, round: 1, square: 2 }[inh["stroke-linecap"]] ?? 0;
          const join =
            { miter: 0, round: 1, bevel: 2 }[inh["stroke-linejoin"]] ?? 0;
          let ml = parseFloat(inh["stroke-miterlimit"]);
          if (isNaN(ml) || ml < 1) ml = 4;
          const lines = [
            setColor(flatten(sc, a, shapeBase)),
            f3(w) + " setlinewidth",
            cap + " setlinecap",
            join + " setlinejoin",
            f3(ml) + " setmiterlimit",
          ];
          let da = (inh["stroke-dasharray"] || "").trim();
          if (da && da !== "none") {
            let arr = da
              .split(/[\s,]+/)
              .map(parseFloat)
              .filter((v) => !isNaN(v) && v >= 0);
            if (arr.length && arr.some((v) => v > 0)) {
              if (arr.length % 2) arr = arr.concat(arr);
              lines.push(
                "[" +
                  arr.map((v) => f3(v * scale)).join(" ") +
                  "] " +
                  f3((parseFloat(inh["stroke-dashoffset"]) || 0) * scale) +
                  " setdash",
              );
            } else lines.push("[] 0 setdash");
          } else lines.push("[] 0 setdash");
          strokeText = lines.join("\n");
        }
      }

      const P = psPath(dev),
        fillOp = eo ? "eofill" : "fill";
      if (fillSolidText && strokeText) {
        emit(P);
        emit("gsave");
        emit(fillSolidText);
        emit(fillOp);
        emit("grestore");
        emit(strokeText);
        emit("stroke");
      } else if (fillSolidText) {
        emit(fillSolidText);
        emit(P);
        emit(fillOp);
      } else if (strokeText) {
        emit(P);
        emit(strokeText);
        emit("stroke");
      } else if (fillDone) {
        /* gradient only */
      }
      if (fillDone && strokeText) {
        emit(P);
        emit(strokeText);
        emit("stroke");
      }
    }

    /* --- tree walk --- */
    let depth = 0;
    function walkChildren(node, st) {
      for (const c of node.children) walk(c, st);
    }
    function walk(e, st, isRoot) {
      if (e.nodeType !== 1 || depth > 60) return;
      const tag = e.localName;
      const own = ownStyle(e);
      if (own.display === "none") return;
      if (
        [
          "defs",
          "clipPath",
          "mask",
          "symbol",
          "linearGradient",
          "radialGradient",
          "pattern",
          "style",
          "title",
          "desc",
          "metadata",
          "marker",
          "filter",
          "script",
          "foreignObject",
        ].includes(tag)
      )
        return;
      if (own.filter && own.filter !== "none")
        warn.add(
          "Filters/effects (blur, shadows…) are not supported and were ignored.",
        );
      const inh = Object.assign({}, st.inh);
      for (const p of INHERIT)
        if (own[p] !== undefined && own[p] !== "inherit") inh[p] = own[p];
      const m = mul(st.m, parseTransform(e.getAttribute("transform")));
      let op = st.op * opacityValue(own.opacity);

      let clipped = false;
      const cpv = own["clip-path"],
        maskValue = own.mask;
      const bounds =
        (cpv && cpv !== "none") || (maskValue && maskValue !== "none")
          ? elementBounds(e)
          : null;
      const applyClip = (cl, kind) => {
        if (!cl) return;
        if (!clipped) {
          emit("gsave");
          clipped = true;
        }
        if (cl.region?.length) {
          emit(psPath(cl.region));
          emit("clip");
          emit("newpath");
        }
        if (cl.segs.length) emit(psPath(cl.segs));
        else emit("newpath");
        emit(cl.eo ? "eoclip" : "clip");
        emit("newpath");
        if (kind === "mask") stats.masks++;
        else stats.clips++;
      };
      if (cpv && cpv !== "none") {
        const id = urlId(cpv),
          ce = id && ids[id];
        if (ce?.localName === "clipPath")
          applyClip(buildClip(ce, m, bounds), "clip");
        else if (id)
          warn.add(
            "A clipping path reference could not be found and was ignored.",
          );
      }
      if (maskValue && maskValue !== "none") {
        const id = urlId(maskValue),
          me = id && ids[id];
        if (me?.localName === "mask")
          applyClip(buildMask(me, m, bounds), "mask");
        else if (id)
          warn.add("A mask reference could not be found and was ignored.");
      }
      depth++;
      const s2 = { m, inh, op };
      switch (tag) {
        case "svg":
          if (isRoot) walkChildren(e, s2);
          else
            walkChildren(e, {
              m: mul(m, [
                1,
                0,
                0,
                1,
                geomAttr(e, "x", "x"),
                geomAttr(e, "y", "y"),
              ]),
              inh,
              op,
            });
          break;
        case "g":
        case "a":
          walkChildren(e, s2);
          break;
        case "switch": {
          const first = [...e.children].find((c) => c.nodeType === 1);
          if (first) walk(first, s2);
          break;
        }
        case "use": {
          const h = hrefOf(e),
            t = h[0] === "#" ? ids[h.slice(1)] : null;
          if (!t) break;
          const um = mul(m, [
            1,
            0,
            0,
            1,
            geomAttr(e, "x", "x"),
            geomAttr(e, "y", "y"),
          ]);
          const s3 = { m: um, inh, op };
          if (t.localName === "symbol" || t.localName === "svg")
            walkChildren(t, s3);
          else walk(t, s3);
          break;
        }
        case "path":
        case "rect":
        case "circle":
        case "ellipse":
        case "line":
        case "polyline":
        case "polygon":
          drawShape(e, tag, inh, m, op);
          break;
        case "text":
          warn.add(
            "<text> found — text is NOT exported. Convert text to outlines in your editor first (stock sites require it).",
          );
          break;
        case "image":
          warn.add("Embedded raster <image> elements are not exported.");
          break;
      }
      depth--;
      if (clipped) emit("grestore");
    }

    const generatedBackground = resolveEpsBackground();
    const x = artboardNumber(X),
      y = artboardNumber(Y),
      w = artboardNumber(W),
      h = artboardNumber(H),
      right = artboardNumber(X + W),
      top = artboardNumber(Y + H);
    if (generatedBackground) {
      emit(setColor(generatedBackground));
      emit(
        `newpath ${x} ${y} moveto ${right} ${y} lineto ${right} ${top} lineto ${x} ${top} lineto closepath fill`,
      );
      stats.shapes++;
    }
    const inh0 = {};
    walk(root, { m: BASE, inh: inh0, op: 1 }, true);
    if (!stats.shapes)
      throw new Error("No drawable vector shapes were found in this SVG.");

    /* --- assemble EPS --- */
    const esc = (s) =>
      String(s)
        .replace(/[^\x20-\x7E]/g, "_")
        .replace(/([()\\])/g, "\\$1");
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const h12 = now.getHours() % 12 || 12;
    const date = `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()} ${h12}:${pad(now.getMinutes())} ${now.getHours() >= 12 ? "PM" : "AM"}`;
    const integerBox = [
      Math.floor(Number(x)),
      Math.floor(Number(y)),
      Math.ceil(Number(right)),
      Math.ceil(Number(top)),
    ].join(" ");
    const highResBox = [x, y, right, top].join(" ");
    const head = [
      "%!PS-Adobe-3.0 EPSF-3.0",
      ...(opts.aiHeader
        ? [
            "%%Creator: Adobe Illustrator(R) 10.0",
            "%%AI8_CreatorVersion: 10.0",
            "%%For: (SVG to EPS Converter) ()",
          ]
        : ["%%Creator: SVG to EPS Converter"]),
      "%%Title: (" + esc(name.replace(/\.svg$/i, "") + ".eps") + ")",
      "%%CreationDate: " + date,
      `%%BoundingBox: ${integerBox}`,
      `%%HiResBoundingBox: ${highResBox}`,
      ...(opts.aiHeader
        ? ["%%DocumentProcessColors: Cyan Magenta Yellow Black"]
        : []),
      "%%LanguageLevel: 2",
      "%%Pages: 1",
      "%%EndComments",
      "%%BeginProlog",
      "%%EndProlog",
      "%%BeginSetup",
      "%%EndSetup",
      "%%Page: 1 1",
      `%%PageBoundingBox: ${integerBox}`,
      "%%BeginPageSetup",
      "%%EndPageSetup",
      "gsave",
      `${x} ${y} moveto ${w} 0 rlineto 0 ${h} rlineto ${artboardNumber(-W)} 0 rlineto closepath clip newpath`,
      "1 setflat",
    ];
    const tail = [
      "grestore",
      "showpage",
      "%%PageTrailer",
      "%%Trailer",
      "%%EOF",
      "",
    ];
    return {
      eps: head.concat(out, tail).join("\n"),
      W,
      H,
      vb,
      artboard,
      artboardSource,
      background: epsBackground
        ? {
            r: epsBackground.r,
            g: epsBackground.g,
            b: epsBackground.b,
            a: epsBackground.a ?? 1,
            source: epsBackground.source,
          }
        : null,
      warnings: [...warn],
      stats,
    };
  }

  /* ============================================================
   JPG preview (>= N px on the longest side, >= M bytes)
   ============================================================ */
  function svgDataUrl(text, vb, pw, ph, clearBackground = false) {
    const doc = parseSvgText(text),
      r = doc.documentElement;
    if (clearBackground) {
      const style = r.getAttribute("style") || "";
      r.setAttribute(
        "style",
        style +
          (style && !style.trim().endsWith(";") ? ";" : "") +
          "background:transparent !important;background-color:transparent !important;",
      );
      r.removeAttribute("background");
      r.removeAttribute("background-color");
    }
    r.setAttribute("viewBox", vb.join(" "));
    r.setAttribute("width", pw);
    r.setAttribute("height", ph);
    r.removeAttribute("x");
    r.removeAttribute("y");
    if (!r.hasAttribute("xmlns"))
      r.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    return (
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(new XMLSerializer().serializeToString(doc))
    );
  }
  const loadImg = (src) =>
    new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () =>
        rej(
          new Error("The browser could not render this SVG for the preview."),
        );
      i.src = src;
    });
  async function renderCanvas(
    text,
    vb,
    pw,
    ph,
    background = "#ffffff",
    clearBackground = false,
  ) {
    const img = await loadImg(svgDataUrl(text, vb, pw, ph, clearBackground));
    const c = document.createElement("canvas");
    c.width = pw;
    c.height = ph;
    const x = c.getContext("2d");
    if (background) {
      x.fillStyle = background;
      x.fillRect(0, 0, pw, ph);
    }
    x.drawImage(img, 0, 0, pw, ph);
    return c;
  }
  const canvasBlob = (c, q) =>
    new Promise((res, rej) =>
      c.toBlob(
        (b) => (b ? res(b) : rej(new Error("JPEG encoding failed."))),
        "image/jpeg",
        q,
      ),
    );
  const canvasPng = (c) =>
    new Promise((res, rej) =>
      c.toBlob(
        (b) => (b ? res(b) : rej(new Error("PNG encoding failed."))),
        "image/png",
      ),
    );

  async function makePreview(text, info, o) {
    const aspect = info.W / info.H;
    const MAXPX = 10000;
    // L = the SHORTEST side; the longest side follows the aspect ratio and is capped at 10000 px
    const dims = (L) => {
      let w, h;
      if (aspect >= 1) {
        h = L;
        w = Math.round(L * aspect);
      } else {
        w = L;
        h = Math.round(L / aspect);
      }
      const big = Math.max(w, h);
      if (big > MAXPX) {
        const k = MAXPX / big;
        w = Math.floor(w * k);
        h = Math.floor(h * k);
      }
      return [Math.max(1, w), Math.max(1, h)];
    };
    const notes = [];
    const done = (canvas, blob, pw, ph) => ({
      canvas,
      blob,
      pw,
      ph,
      notes,
      reached: blob.size >= o.minBytes,
    });
    let [pw, ph] = dims(o.minPx);
    if (Math.min(pw, ph) < o.minPx)
      notes.push(
        "Extreme aspect ratio: both sides cannot be ≥ " +
          o.minPx +
          " px while staying ≤ 10000 px",
      );
    let canvas = await renderCanvas(text, info.vb, pw, ph),
      blob;
    for (const q of [0.92, 0.97, 1]) {
      blob = await canvasBlob(canvas, q);
      if (blob.size >= o.minBytes) {
        if (q > 0.92)
          notes.push("JPEG quality raised to " + Math.round(q * 100) + "%");
        return done(canvas, blob, pw, ph);
      }
    }
    if (o.enlarge) {
      const seen = new Set([o.minPx]);
      for (const k of [1.25, 1.5, 2]) {
        const L = Math.min(MAXPX, Math.round(o.minPx * k));
        if (seen.has(L)) continue;
        seen.add(L);
        [pw, ph] = dims(L);
        canvas = await renderCanvas(text, info.vb, pw, ph);
        for (const q of [0.95, 1]) {
          blob = await canvasBlob(canvas, q);
          if (blob.size >= o.minBytes) {
            notes.push(`Enlarged to ${pw}×${ph}px to reach the size`);
            return done(canvas, blob, pw, ph);
          }
        }
      }
      notes.push(`Enlarged to ${pw}×${ph}px`);
    }
    if (o.grain) {
      const ctx = canvas.getContext("2d");
      const base = ctx.getImageData(0, 0, pw, ph);
      for (const amp of [1, 2, 3, 4, 6, 8]) {
        const d = new ImageData(new Uint8ClampedArray(base.data), pw, ph),
          px = d.data;
        for (let i = 0; i < px.length; i += 4) {
          px[i] += (Math.random() * 2 - 1) * amp;
          px[i + 1] += (Math.random() * 2 - 1) * amp;
          px[i + 2] += (Math.random() * 2 - 1) * amp;
        }
        ctx.putImageData(d, 0, 0);
        blob = await canvasBlob(canvas, 0.95);
        if (blob.size >= o.minBytes) {
          notes.push("Invisible grain added (±" + amp + "/255)");
          return done(canvas, blob, pw, ph);
        }
      }
      notes.push("Grain added but the size was still not reached");
    }
    return done(canvas, blob, pw, ph);
  }
  function thumbOf(canvas) {
    const scale = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale)),
      h = Math.max(1, Math.round(canvas.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(canvas, 0, 0, w, h);
    return c.toDataURL("image/jpeg", 0.85);
  }

  /* ============================================================
   EPS preview bitmap (standard EPSI %%BeginPreview block) — raises the EPS
   file size legitimately so it meets the stock site's minimum
   ============================================================ */
  const HEX = Array.from({ length: 256 }, (_, i) =>
    i.toString(16).padStart(2, "0"),
  );
  function previewBlock(gray, pw, ph) {
    const per = 64,
      lines = Math.ceil(gray.length / per);
    const out = ["%%BeginPreview: " + pw + " " + ph + " 8 " + lines];
    for (let i = 0; i < gray.length; i += per) {
      let l = "% ";
      const end = Math.min(gray.length, i + per);
      for (let j = i; j < end; j++) l += HEX[gray[j]];
      out.push(l);
    }
    out.push("%%EndPreview");
    return out.join("\n") + "\n";
  }
  function addEpsPreview(
    eps,
    canvas,
    info,
    minBytes,
    background = info.background,
  ) {
    if (eps.length >= minBytes) return { eps, added: 0 };
    const fill =
      typeof background === "string"
        ? background
        : background
          ? `rgb(${Math.round(background.r)},${Math.round(background.g)},${Math.round(background.b)})`
          : "#fff";
    const aspect = info.W / info.H;
    let px = Math.ceil((minBytes - eps.length) / 2.046875) + 2000,
      res = eps,
      pw = 0,
      ph = 0;
    for (let tries = 0; tries < 4; tries++) {
      px = Math.min(px, 40e6);
      ph = Math.max(1, Math.ceil(Math.sqrt(px / aspect)));
      pw = Math.max(1, Math.ceil(px / ph));
      const c = document.createElement("canvas");
      c.width = pw;
      c.height = ph;
      const x = c.getContext("2d");
      x.fillStyle = fill;
      x.fillRect(0, 0, pw, ph);
      x.imageSmoothingQuality = "high";
      x.drawImage(canvas, 0, 0, pw, ph);
      const d = x.getImageData(0, 0, pw, ph).data,
        gray = new Uint8Array(pw * ph);
      for (let i = 0, j = 0; i < d.length; i += 4, j++)
        gray[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      res = eps.replace(
        "\n%%EndComments\n",
        "\n" + previewBlock(gray, pw, ph) + "%%EndComments\n",
      );
      if (res.length >= minBytes) break;
      px += (minBytes - res.length) / 2 + 2000;
    }
    return { eps: res, added: res.length - eps.length, pw, ph };
  }

  const baseName = (n) =>
    String(n)
      .replace(/\.svg$/i, "")
      .replace(/[^\w\-. ]+/g, "_") || "design";
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  function crc32(data) {
    let c = 0xffffffff;
    for (const b of data) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function zipOf(items) {
    const files = [],
      used = new Set(),
      encoder = new TextEncoder();
    for (const item of items) {
      const base = baseName(item.name);
      let folderBase = base,
        suffix = 2;
      while (used.has(folderBase.toLowerCase()))
        folderBase = base + "_" + suffix++;
      used.add(folderBase.toLowerCase());
      const outputs = item.outputs || {
        eps: item.epsBlob,
        jpg: item.jpgBlob,
        png: item.pngBlob,
        svg: item.svgBlob,
      };
      for (const [format, blob] of Object.entries(outputs))
        if (blob)
          files.push({
            name: folderBase + "." + format,
            data: new Uint8Array(await blob.arrayBuffer()),
          });
    }
    if (!files.length) throw new Error("There are no files to download yet.");
    const local = [],
      central = [];
    let offset = 0,
      centralSize = 0;
    const header = (size, signature) => {
      const a = new Uint8Array(size);
      new DataView(a.buffer).setUint32(0, signature, true);
      return a;
    };
    const now = new Date(),
      time =
        (now.getHours() << 11) |
        (now.getMinutes() << 5) |
        (now.getSeconds() >> 1),
      date =
        ((now.getFullYear() - 1980) << 9) |
        ((now.getMonth() + 1) << 5) |
        now.getDate();
    for (const file of files) {
      const name = encoder.encode(file.name),
        crc = crc32(file.data),
        size = file.data.length;
      const h = header(30, 0x04034b50),
        v = new DataView(h.buffer);
      v.setUint16(4, 20, true);
      v.setUint16(6, 0x0800, true);
      v.setUint16(10, time, true);
      v.setUint16(12, date, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, size, true);
      v.setUint32(22, size, true);
      v.setUint16(26, name.length, true);
      const c = header(46, 0x02014b50),
        cv = new DataView(c.buffer);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      local.push(h, name, file.data);
      central.push(c, name);
      offset += h.length + name.length + size;
      centralSize += c.length + name.length;
    }
    const end = header(22, 0x06054b50),
      ev = new DataView(end.buffer);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    return new Blob([...local, ...central, end], { type: "application/zip" });
  }

  window.VectorConverter = {
    convertSvg,
    parseSvgText,
    inspectSvg,
    maskOptions,
    getClippingMask,
    applyClippingMask,
    removeClippingMask,
    svgDataUrl,
    renderCanvas,
    canvasBlob,
    canvasPng,
    makePreview,
    thumbOf,
    addEpsPreview,
    zipOf,
    baseName,
    fmtBytes,
  };
})();
