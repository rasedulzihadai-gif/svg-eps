import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";
import os from "node:os";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import { createAppServer } from "../server.mjs";

const require = createRequire(import.meta.url);
let browser, server, origin;

before(async () => {
  if (process.platform === "linux") {
    const root = path.resolve(
      path.dirname(require.resolve("@sparticuz/chromium")),
      "..",
    );
    const { default: fs } = require("@sparticuz/chromium/build/lambdafs.js");
    await fs.inflate(path.join(root, "bin", "al2023.tar.br"));
    const lib = path.join(os.tmpdir(), "al2023", "lib");
    process.env.LD_LIBRARY_PATH = [lib, process.env.LD_LIBRARY_PATH]
      .filter(Boolean)
      .join(":");
  }
  browser = await puppeteer.launch({
    args: chromium.args,
    executablePath: await chromium.executablePath(),
    headless: true,
  });
  server = createAppServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function open(viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin, { waitUntil: "networkidle0" });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: "networkidle0" });
  return { page, context: { close: () => page.close() }, errors };
}
async function value(page, selector) {
  return page.$eval(selector, (e) => e.value);
}
async function text(page, selector) {
  return page.$eval(selector, (e) => e.textContent.trim());
}
async function waitStatus(page, status = "Converted") {
  await page.waitForFunction(
    (s) => document.querySelector(".status-pill")?.textContent.includes(s),
    { timeout: 30000 },
    status,
  );
}
async function input(page, selector, value) {
  await page.$eval(
    selector,
    (e, v) => {
      e.value = v;
      e.dispatchEvent(new Event("input", { bubbles: true }));
    },
    value,
  );
}
async function select(page, selector, value) {
  await page.select(selector, value);
}
async function upload(page, entries) {
  await page.$eval(
    "#file",
    (e, values) => {
      const dt = new DataTransfer();
      values.forEach((f) =>
        dt.items.add(new File([f.source], f.name, { type: "image/svg+xml" })),
      );
      e.files = dt.files;
      e.dispatchEvent(new Event("change", { bubbles: true }));
    },
    entries,
  );
}

const simple =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#ff0000"/></svg>';

function epsBox(eps, name = "BoundingBox") {
  return eps
    .split("\n")
    .find((line) => line.startsWith(`%%${name}:`))
    ?.slice(name.length + 4);
}
function artboardClip(x, y, w, h) {
  return `gsave\n${x} ${y} moveto ${w} 0 rlineto 0 ${h} rlineto -${w} 0 rlineto closepath clip newpath\n1 setflat`;
}
function psCount(eps, operator) {
  return eps.split("\n").filter((line) => line === operator).length;
}

test(
  "workspace loads with local sample, no external requests, and working navigation",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    assert.match(await page.title(), /VectorForge/);
    assert.equal(await text(page, "#editorName"), "orbit-mark.svg");
    assert.equal(await text(page, "#queueCount"), "1");
    assert.equal(await text(page, "#convertLabel"), "Convert 1 file");
    assert.equal(
      await page.$eval("#artImage", (e) => e.complete && e.naturalWidth > 0),
      true,
    );
    assert.equal(
      await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .every(
            (r) =>
              new URL(r.name).origin === location.origin ||
              r.name.startsWith("data:"),
          ),
      ),
      true,
    );
    await page.click("#historyNav");
    assert.equal(await page.$eval("#historyPage", (e) => e.hidden), false);
    assert.match(await text(page, "#historyList"), /fresh start/i);
    await page.click("#workspaceNav");
    assert.equal(await page.$eval("#workspacePage", (e) => e.hidden), false);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "live SVG editor updates artwork and resets edits",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await page.click("#codeTab");
    await input(page, "#svgCode", simple);
    await page.waitForFunction(
      () =>
        document.querySelector("#artDimensions").textContent === "120 × 80 px",
    );
    assert.equal(await text(page, "#editorSub"), "Edited locally");
    assert.equal(await text(page, "#convertLabel"), "Convert 1 file");
    await page.click("#resetCode");
    await page.waitForFunction(
      () =>
        document.querySelector("#artDimensions").textContent === "320 × 320 px",
    );
    assert.equal(await text(page, "#editorSub"), "Sample artwork");
    await page.click("#previewTab");
    assert.equal(await page.$eval("#previewPane", (e) => e.hidden), false);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "presets, custom settings, and theme persist locally",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await select(page, "#preset", "print");
    assert.equal(await value(page, "#mode"), "cmyk");
    assert.equal(await value(page, "#minpx"), "3000");
    await page.click("#presetsNav");
    await input(page, "#presetName", "My export");
    await page.click("#savePresetForm button");
    assert.equal(await value(page, "#preset"), "custom-my-export");
    await page.click('[data-close="presetsDialog"]');
    await page.click("#themeToggle");
    assert.equal(await page.$eval("html", (e) => e.dataset.theme), "light");
    await page.reload({ waitUntil: "networkidle0" });
    assert.equal(await page.$eval("html", (e) => e.dataset.theme), "light");
    assert.equal(await value(page, "#preset"), "custom-my-export");
    assert.equal(await value(page, "#minpx"), "3000");
    await select(page, "#preset", "web");
    assert.deepEqual(
      await page.$$eval(".format-option input:checked", (e) =>
        e.map((i) => i.value),
      ),
      ["png", "svg"],
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "sample converts to EPS and JPG and appears in real history",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await page.click("#convertButton");
    await waitStatus(page);
    assert.equal(await text(page, "#historyCount"), "1");
    assert.equal(await page.$eval("#downloadAll", (e) => e.disabled), false);
    assert.match(await text(page, ".file-size"), /EPS/);
    await page.click(".file-menu summary");
    const labels = await page.$$eval(".file-menu-content button", (e) =>
      e.map((b) => b.textContent),
    );
    assert(labels.includes("Download EPS"));
    assert(labels.includes("Download JPG"));
    await page.click("#historyNav");
    assert.match(await text(page, "#historyList"), /orbit-mark.svg/);
    assert.equal(await text(page, "#historySuccess"), "1");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "PNG and SVG output options and transparent PNG work",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await select(page, "#preset", "web");
    await input(page, "#minpx", "100");
    await page.click("#convertButton");
    await waitStatus(page);
    await page.click(".file-menu summary");
    const labels = await page.$$eval(".file-menu-content button", (e) =>
      e.map((b) => b.textContent),
    );
    assert(labels.includes("Download PNG"));
    assert(labels.includes("Download SVG"));
    assert(!labels.includes("Download EPS"));
    const png = await page.evaluate(async () => {
      const c = await VectorConverter.renderCanvas(
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5" fill="red"/></svg>',
        [0, 0, 10, 10],
        10,
        10,
        null,
      );
      const data = c.getContext("2d").getImageData(9, 9, 1, 1).data;
      return [...data];
    });
    assert.deepEqual(png, [0, 0, 0, 0]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "invalid SVG is reported and valid batch files still convert",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await upload(page, [
      { name: "broken.svg", source: "<svg><broken>" },
      { name: "valid.svg", source: simple },
    ]);
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#queueList .status-pill").length === 2 &&
        [...document.querySelectorAll("#queueList .status-pill")].some((e) =>
          e.textContent.includes("Error"),
        ) &&
        [...document.querySelectorAll("#queueList .status-pill")].some((e) =>
          e.textContent.includes("Converted"),
        ),
      { timeout: 30000 },
    );
    assert.match(await text(page, ".file-warning.error"), /valid SVG\/XML/i);
    assert.equal(await text(page, "#historyCount"), "2");
    await select(page, "#queueFilter", "error");
    assert.equal(await page.$$eval(".file-row", (e) => e.length), 1);
    assert.match(await text(page, ".file-row"), /broken.svg/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "ZIP export is valid, collision-safe, and includes selected formats",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const bytes = await page.evaluate(async () => {
      const blob = await VectorConverter.zipOf([
        {
          name: "same.svg",
          outputs: { eps: new Blob(["eps"]), jpg: new Blob(["jpg"]) },
        },
        { name: "same.svg", outputs: { png: new Blob(["png"]) } },
      ]);
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const b = Buffer.from(bytes);
    assert.equal(b.readUInt32LE(0), 0x04034b50);
    assert.equal(b.readUInt32LE(b.length - 22), 0x06054b50);
    assert.equal(b.readUInt16LE(b.length - 12), 3);
    const names = [];
    let pos = 0;
    while (b.readUInt32LE(pos) === 0x04034b50) {
      const nameLength = b.readUInt16LE(pos + 26),
        extra = b.readUInt16LE(pos + 28),
        size = b.readUInt32LE(pos + 18);
      names.push(b.subarray(pos + 30, pos + 30 + nameLength).toString());
      pos += 30 + nameLength + extra + size;
    }
    assert.deepEqual(names, ["same.eps", "same.jpg", "same_2.png"]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "mobile layout stays within the viewport and controls remain reachable",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open({
      width: 390,
      height: 844,
      isMobile: true,
      hasTouch: true,
    });
    assert.equal(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
      true,
    );
    await page.click("#codeTab");
    assert.equal(await page.$eval("#codePane", (e) => e.hidden), false);
    assert.equal(
      await page.$eval(
        "#settingsNav",
        (e) =>
          getComputedStyle(e).display === "none" ||
          getComputedStyle(e.parentElement).display === "none",
      ),
      true,
    );
    await page.click("#previewTab");
    assert.equal(await page.$eval("#previewPane", (e) => e.hidden), false);
    await page.click("#maskButton");
    await page.click('[data-mask-shape="rounded"]');
    assert.equal(await page.$eval("#maskPanel", (e) => e.hidden), false);
    assert.equal(
      await page.$eval("#maskPanel", (e) => e.scrollHeight === e.clientHeight),
      true,
    );
    assert.equal(
      await page.$eval("#applyMask", (e) => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      }),
      true,
    );
    assert.equal(
      await page.$eval("#maskOverlay", (e) => e.hasAttribute("hidden")),
      false,
    );
    await page.click("#applyMask");
    assert.equal(await page.$eval("#maskPanel", (e) => e.hidden), true);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "converter emits EPS vector paths and reports unsupported text",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#ff0000"/><text x="2" y="20">Hello</text></svg>';
      const converted = VectorConverter.convertSvg(source, "vector.svg", {
        targetLong: 0,
        cmyk: false,
      });
      return {
        eps: converted.eps,
        warnings: converted.warnings,
        shapes: converted.stats.shapes,
      };
    });
    assert.match(result.eps, /^%!PS-Adobe-3\.0 EPSF-3\.0/);
    assert.match(result.eps, /setrgbcolor/);
    assert.match(result.eps, /lineto/);
    assert.match(result.eps, /%%EOF/);
    assert.equal(result.shapes, 1);
    assert(result.warnings.some((w) => w.includes("<text>")));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "clipping mask editor previews, applies, and removes a mask",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await page.click("#maskButton");
    assert.equal(await page.$eval("#maskPanel", (e) => e.hidden), false);
    assert.equal(await value(page, "#maskWidth"), "256");
    assert.equal(
      await page.$eval("#maskOverlay", (e) => e.hasAttribute("hidden")),
      false,
    );
    assert.equal(
      await page.$eval("#maskOutlineEllipse", (e) => e.hasAttribute("hidden")),
      false,
    );
    assert.match(
      decodeURIComponent(await page.$eval("#artImage", (e) => e.src)),
      /clipPath/,
    );
    const original = await value(page, "#svgCode");
    await input(page, "#maskWidth", "120");
    await page.click("#closeMask");
    assert.equal(await value(page, "#svgCode"), original);
    assert.equal(
      await page.$eval("#maskOverlay", (e) => e.hasAttribute("hidden")),
      true,
    );
    await page.click("#maskButton");
    assert.equal(await value(page, "#maskWidth"), "256");
    await page.click('[data-mask-shape="rounded"]');
    assert.equal(
      await page.$eval("#maskOutlineRect", (e) => e.hasAttribute("hidden")),
      false,
    );
    assert.equal(
      await page.$eval("#maskOutlineEllipse", (e) => e.hasAttribute("hidden")),
      true,
    );
    await input(page, "#maskX", "100");
    await input(page, "#maskY", "100");
    await input(page, "#maskWidth", "200");
    await input(page, "#maskHeight", "160");
    await input(page, "#maskRadius", "20");
    await page.click("#applyMask");
    assert.equal(await page.$eval("#maskPanel", (e) => e.hidden), true);
    assert.equal(
      await page.$eval("#maskButton", (e) => e.classList.contains("active")),
      true,
    );
    const applied = await page.evaluate(() =>
      VectorConverter.getClippingMask(document.querySelector("#svgCode").value),
    );
    assert.equal(applied.shape, "rounded");
    assert.equal(applied.width, 200);
    assert.equal(applied.height, 160);
    assert.equal(applied.radius, 20);
    assert.equal(
      await page.evaluate(
        () =>
          VectorConverter.convertSvg(
            document.querySelector("#svgCode").value,
            "masked.svg",
            {},
          ).stats.clips,
      ),
      1,
    );
    await page.click("#maskButton");
    assert.equal(await page.$eval("#removeMask", (e) => e.disabled), false);
    await page.click("#resetMask");
    assert.equal(await value(page, "#maskWidth"), "256");
    assert.equal(
      await page.$eval('[data-mask-shape="ellipse"]', (e) =>
        e.getAttribute("aria-pressed"),
      ),
      "true",
    );
    await page.click("#removeMask");
    assert.equal(
      await page.evaluate(() =>
        VectorConverter.getClippingMask(
          document.querySelector("#svgCode").value,
        ),
      ),
      null,
    );
    assert.equal(
      await page.$eval("#maskButton", (e) => e.classList.contains("active")),
      false,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "clipping masks affect raster previews and can be inverted",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const pixels = await page.evaluate(async (source) => {
      const options = { shape: "ellipse", x: 20, y: 10, width: 80, height: 60 };
      const normal = VectorConverter.applyClippingMask(source, options);
      const inverted = VectorConverter.applyClippingMask(source, {
        ...options,
        invert: true,
      });
      const sample = async (text, x, y) => {
        const canvas = await VectorConverter.renderCanvas(
          text,
          [0, 0, 120, 80],
          120,
          80,
          null,
        );
        return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
      };
      return {
        outside: await sample(normal, 0, 0),
        inside: await sample(normal, 60, 40),
        invertedOutside: await sample(inverted, 0, 0),
        invertedInside: await sample(inverted, 60, 40),
        eps: VectorConverter.convertSvg(inverted, "mask.svg", {}).eps,
      };
    }, simple);
    assert.equal(pixels.outside[3], 0);
    assert.deepEqual(pixels.inside, [255, 0, 0, 255]);
    assert.deepEqual(pixels.invertedOutside, [255, 0, 0, 255]);
    assert.equal(pixels.invertedInside[3], 0);
    assert.match(pixels.eps, /eoclip/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "object-bounding-box clipping paths support groups and use references",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100"><defs><rect id="piece" width="0.5" height="1"/><clipPath id="clip" clipPathUnits="objectBoundingBox"><g transform="translate(.25 0)"><use href="#piece"/></g></clipPath></defs><rect x="10" y="20" width="100" height="50" fill="red" clip-path="url(#clip)"/></svg>';
      const output = VectorConverter.convertSvg(source, "object.svg", {});
      const curve =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><clipPath id="box" clipPathUnits="objectBoundingBox"><rect width="1" height="1"/></clipPath></defs><path d="M10 20 C10 100 90 100 90 20 Z" clip-path="url(#box)" fill="red"/></svg>';
      const curved = VectorConverter.convertSvg(curve, "curve.svg", {});
      return {
        eps: output.eps,
        clips: output.stats.clips,
        warnings: output.warnings,
        curved: curved.eps,
      };
    });
    assert.equal(result.clips, 1);
    assert.match(result.eps, /35 80 moveto/);
    assert.match(result.eps, /clip/);
    assert.match(
      result.curved,
      /10 80 moveto\n90 80 lineto\n90 20 lineto\n10 20 lineto\nclosepath\nclip/,
    );
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "simple black and white SVG masks export as vector clipping paths",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(async () => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><mask id="hole"><rect width="100" height="100" fill="white"/><circle cx="50" cy="50" r="20" fill="black"/></mask></defs><rect width="100" height="100" fill="red" mask="url(#hole)"/></svg>';
      const output = VectorConverter.convertSvg(source, "mask.svg", {});
      const canvas = await VectorConverter.renderCanvas(
        source,
        [0, 0, 100, 100],
        100,
        100,
        null,
      );
      return {
        eps: output.eps,
        masks: output.stats.masks,
        warnings: output.warnings,
        corner: [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data],
        center: [...canvas.getContext("2d").getImageData(50, 50, 1, 1).data],
      };
    });
    assert.equal(result.masks, 1);
    assert.match(result.eps, /eoclip/);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.corner, [255, 0, 0, 255]);
    assert.equal(result.center[3], 0);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "unsupported soft SVG masks warn instead of failing conversion",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><linearGradient id="fade"><stop stop-color="white"/><stop offset="1" stop-color="black"/></linearGradient><mask id="soft"><rect width="100" height="100" fill="url(#fade)"/></mask></defs><rect width="100" height="100" fill="red" mask="url(#soft)"/></svg>';
      const output = VectorConverter.convertSvg(source, "soft.svg", {});
      return { masks: output.stats.masks, warnings: output.warnings };
    });
    assert.equal(result.masks, 0);
    assert(result.warnings.some((w) => w.includes("Complex SVG masks")));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "mask edits preserve existing SVG IDs and binary alpha masks",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><rect id="vectorforge-clipping-mask" width="10" height="10"/></defs><rect width="100" height="100" fill="red"/></svg>';
      const first = VectorConverter.applyClippingMask(source, {
        shape: "rectangle",
        x: 10,
        y: 10,
        width: 50,
        height: 50,
      });
      const second = VectorConverter.applyClippingMask(first, {
        shape: "ellipse",
        x: 20,
        y: 20,
        width: 30,
        height: 30,
      });
      const restored = VectorConverter.removeClippingMask(second);
      const alpha =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><style>.alpha { mask-type: alpha; }</style><mask id="alpha" class="alpha"><rect width="100" height="100" fill="black"/></mask></defs><rect width="100" height="100" fill="red" mask="url(#alpha)"/></svg>';
      return {
        first: VectorConverter.getClippingMask(first),
        second: VectorConverter.getClippingMask(second),
        restored,
        alpha: VectorConverter.convertSvg(alpha, "alpha.svg", {}),
      };
    });
    assert.equal(result.first.id, "vectorforge-clipping-mask-2");
    assert.equal(result.second.id, result.first.id);
    assert.equal(result.second.shape, "ellipse");
    assert.match(result.restored, /id="vectorforge-clipping-mask"/);
    assert.doesNotMatch(result.restored, /data-vectorforge-mask/);
    assert.equal(result.alpha.stats.masks, 1);
    assert.deepEqual(result.alpha.warnings, []);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "EPS preserves SVG backgrounds and flattens transparency onto black",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" style="background:#000"><rect x="10" y="10" width="20" height="20" fill="white" opacity="0.5"/></svg>';
      const css = VectorConverter.convertSvg(source, "black.svg", {});
      const transparent = VectorConverter.convertSvg(
        source,
        "transparent.svg",
        { epsBackground: "transparent" },
      );
      const explicit = VectorConverter.convertSvg(
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect x="10" y="10" width="20" height="20" fill="white" opacity="50%"/></svg>',
        "explicit.svg",
        { epsBackground: "black" },
      );
      return { css, transparent, explicit };
    });
    assert.deepEqual(result.css.background, {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      source: "svg",
    });
    assert.match(
      result.css.eps,
      /0 0 0 setrgbcolor\nnewpath 0 0 moveto 120 0 lineto 120 80 lineto 0 80 lineto closepath fill/,
    );
    assert.match(result.css.eps, /0\.5 0\.5 0\.5 setrgbcolor/);
    assert(result.css.warnings.some((w) => w.includes("EPS background")));
    assert.equal(result.transparent.background, null);
    assert.doesNotMatch(
      result.transparent.eps,
      /0 0 0 setrgbcolor\nnewpath 0 0 moveto 120 0 lineto 120 80 lineto 0 80 lineto closepath fill/,
    );
    assert.match(result.transparent.eps, /1 1 1 setrgbcolor/);
    assert.deepEqual(result.explicit.background, {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      source: "setting",
    });
    assert.match(result.explicit.eps, /0\.5 0\.5 0\.5 setrgbcolor/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "percentage SVG backgrounds and clipping geometry use the viewport",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="100%" height="100%" fill="#000"/><rect x="10" y="10" width="20" height="20" fill="white" opacity="0.5"/></svg>';
      const clip =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100"><defs><clipPath id="clip" clipPathUnits="objectBoundingBox"><rect width="50%" height="100%"/></clipPath></defs><rect x="10" y="20" width="100" height="50" fill="red" clip-path="url(#clip)"/></svg>';
      const output = VectorConverter.convertSvg(source, "percent.svg", {}),
        clipped = VectorConverter.convertSvg(clip, "clip.svg", {});
      return { output, clipped };
    });
    assert.deepEqual(result.output.background, {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      source: "rect",
    });
    assert.match(
      result.output.eps,
      /0 80 moveto\n120 80 lineto\n120 0 lineto\n0 0 lineto\nclosepath\nfill/,
    );
    assert.match(result.output.eps, /0\.5 0\.5 0\.5 setrgbcolor/);
    assert.match(
      result.clipped.eps,
      /10 80 moveto\n60 80 lineto\n60 30 lineto\n10 30 lineto\nclosepath\nclip/,
    );
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "EPS preview bitmap follows the selected background and clears SVG CSS when overridden",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(async () => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" style="background:#fff"><rect x="10" y="10" width="20" height="20" fill="red"/></svg>';
      const info = VectorConverter.convertSvg(source, "preview.svg", {
        epsBackground: "black",
      });
      const canvas = await VectorConverter.renderCanvas(
        source,
        info.vb,
        120,
        80,
        null,
        true,
      );
      const preview = VectorConverter.addEpsPreview(
        info.eps,
        canvas,
        info,
        10000,
        info.background,
      );
      const header = preview.eps.match(
        /%%BeginPreview: (\d+) (\d+) (\d+) (\d+)/,
      );
      const data = preview.eps
        .split("%%BeginPreview:")[1]
        .split("%%EndPreview")[0]
        .split("\n")
        .slice(1)
        .filter((l) => l.startsWith("% "));
      return {
        background: info.background,
        corner: [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data],
        header: header && header.slice(1).map(Number),
        lines: data.length,
        first: data[0].slice(2, 4),
        maxLine: Math.max(...data.map((l) => l.length)),
      };
    });
    assert.deepEqual(result.background, {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      source: "setting",
    });
    assert.deepEqual(result.corner, [0, 0, 0, 0]);
    assert.equal(result.header[2], 8);
    assert.equal(result.header[3], result.lines);
    assert.equal(result.first, "00");
    assert(result.maxLine <= 130);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "EPS background controls persist and custom color is available",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await select(page, "#epsbackground", "black");
    await page.reload({ waitUntil: "networkidle0" });
    assert.equal(await value(page, "#epsbackground"), "black");
    await select(page, "#epsbackground", "custom");
    assert.equal(await page.$eval("#epsColorField", (e) => e.hidden), false);
    await input(page, "#epscolor", "#123456");
    assert.equal(await text(page, "#epsColorValue"), "#123456");
    await page.reload({ waitUntil: "networkidle0" });
    assert.equal(await value(page, "#epsbackground"), "custom");
    assert.equal(await value(page, "#epscolor"), "#123456");
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "EPS export uses the selected black background for its preview bitmap",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    await select(page, "#epsbackground", "black");
    await input(page, "#minpx", "100");
    await page.evaluate(() => {
      const original = VectorConverter.addEpsPreview;
      VectorConverter.addEpsPreview = (...args) => {
        window.epsPreviewCall = {
          background: args[4],
          corner: [...args[1].getContext("2d").getImageData(0, 0, 1, 1).data],
        };
        return original(...args);
      };
    });
    await page.click("#convertButton");
    await waitStatus(page);
    const call = await page.evaluate(() => window.epsPreviewCall);
    assert.deepEqual(call.background, {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      source: "setting",
    });
    assert.deepEqual(call.corner, [0, 0, 0, 0]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "EPS artboard clips overflowing editable vectors without expanding its bounds",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const base =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" overflow="visible"><rect width="120" height="80" fill="white"/>';
      const overflow =
        '<path d="M-40 -20 L180 120 C220 140 240 160 260 180 Z" fill="red" stroke="blue" stroke-width="2"/>';
      return {
        plain: VectorConverter.convertSvg(base + "</svg>", "plain.svg", {}),
        overflow: VectorConverter.convertSvg(base + overflow + "</svg>", "overflow.svg", {}),
      };
    });
    for (const output of [result.plain, result.overflow]) {
      assert.equal(epsBox(output.eps), "0 0 120 80");
      assert.equal(epsBox(output.eps, "HiResBoundingBox"), "0 0 120 80");
      assert.equal(epsBox(output.eps, "PageBoundingBox"), "0 0 120 80");
      assert(output.eps.includes(artboardClip(0, 0, 120, 80)));
      assert.match(output.eps, /grestore\nshowpage\n%%PageTrailer\n%%Trailer\n%%EOF/);
      assert.equal(psCount(output.eps, "gsave"), psCount(output.eps, "grestore"));
      assert.doesNotMatch(output.eps, /\b(?:image|colorimage|imagemask)\b/);
    }
    assert.deepEqual(result.overflow.artboard, [0, 0, 120, 80]);
    assert.equal(result.overflow.artboardSource, "dimensions");
    assert.match(result.overflow.eps, /-40 100 moveto\n180 -40 lineto/);
    assert.match(result.overflow.eps, /curveto/);
    assert.match(result.overflow.eps, /\nfill\n/);
    assert.match(result.overflow.eps, /\nstroke\n/);
    assert.equal(result.overflow.stats.shapes, 2);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "viewBox dimensions take precedence and its origin normalizes to zero",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="10,20,100,80"><path d="M10 20 L30 20 L30 30 L10 30 Z" fill="red"/><path d="M10 20 L110 20 L110 100 L10 100 Z" fill="none" stroke="black"/><path d="M-200 -100 L500 300" fill="none" stroke="black"/></svg>';
      return {
        meta: VectorConverter.inspectSvg(source),
        output: VectorConverter.convertSvg(source, "viewport.svg", {}),
      };
    });
    assert.deepEqual(result.meta.vb, [10, 20, 100, 80]);
    assert.deepEqual(result.meta.artboard, [0, 0, 100, 80]);
    assert.equal(result.meta.width, 100);
    assert.equal(result.meta.height, 80);
    assert.deepEqual(result.output.artboard, [0, 0, 100, 80]);
    assert.equal(result.output.artboardSource, "viewBox");
    assert.equal(result.output.W, 100);
    assert.equal(result.output.H, 80);
    assert.equal(epsBox(result.output.eps), "0 0 100 80");
    assert.equal(epsBox(result.output.eps, "HiResBoundingBox"), "0 0 100 80");
    assert.equal(epsBox(result.output.eps, "PageBoundingBox"), "0 0 100 80");
    assert(result.output.eps.includes(artboardClip(0, 0, 100, 80)));
    assert.match(result.output.eps, /0 80 moveto\n20 80 lineto\n20 70 lineto\n0 70 lineto/);
    assert.match(result.output.eps, /0 80 moveto\n100 80 lineto\n100 0 lineto\n0 0 lineto/);
    assert.match(result.output.eps, /-210 200 moveto\n490 -200 lineto/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "a painted background rectangle defines missing SVG dimensions and normalizes its origin",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(async () => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg"><defs><rect width="900" height="900" fill="red"/></defs><rect width="500" height="500" display="none"/><g><rect x="15" y="25" width="90" height="60" fill="#000"/></g><path d="M-500 -500 L900 900" stroke="white" fill="none"/></svg>';
      const meta = VectorConverter.inspectSvg(source),
        output = VectorConverter.convertSvg(source, "background.svg", {}),
        canvas = await VectorConverter.renderCanvas(source, meta.vb, 90, 60, null);
      return {
        meta,
        output,
        corner: [...canvas.getContext("2d").getImageData(0, 0, 1, 1).data],
      };
    });
    assert.deepEqual(result.meta.vb, [15, 25, 90, 60]);
    assert.equal(result.meta.artboardSource, "background");
    assert.deepEqual(result.output.artboard, [0, 0, 90, 60]);
    assert.equal(epsBox(result.output.eps), "0 0 90 60");
    assert.equal(epsBox(result.output.eps, "HiResBoundingBox"), "0 0 90 60");
    assert(result.output.eps.includes(artboardClip(0, 0, 90, 60)));
    assert.equal(result.output.background.source, "rect");
    assert.match(result.output.eps, /0 60 moveto\n90 60 lineto\n90 0 lineto\n0 0 lineto/);
    assert.deepEqual(result.corner, [0, 0, 0, 255]);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "root dimensions and defaults are not replaced by smaller or later artwork",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const path = '<path d="M-1000 -1000 L1000 1000" fill="none" stroke="black"/>';
      const explicit =
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect x="10" y="10" width="20" height="20" fill="black"/>' + path + "</svg>";
      const noCanvas = '<svg xmlns="http://www.w3.org/2000/svg">' + path + '<rect x="10" y="10" width="20" height="20" fill="black"/></svg>';
      const partial = '<svg xmlns="http://www.w3.org/2000/svg" width="120"><rect width="90" height="60" fill="black"/></svg>';
      const styled = '<svg xmlns="http://www.w3.org/2000/svg" style="width:2in;height:1in"><rect width="144" height="72" fill="black"/></svg>';
      const outline = '<svg xmlns="http://www.w3.org/2000/svg"><rect x="5" y="7" width="40" height="30" fill="none" stroke="black"/></svg>';
      return {
        explicit: VectorConverter.convertSvg(explicit, "explicit.svg", {}),
        noCanvas: VectorConverter.convertSvg(noCanvas, "default.svg", {}),
        partial: VectorConverter.convertSvg(partial, "partial.svg", {}),
        styled: VectorConverter.convertSvg(styled, "styled.svg", {}),
        outline: VectorConverter.convertSvg(outline, "outline.svg", {}),
      };
    });
    assert.deepEqual(result.explicit.artboard, [0, 0, 120, 80]);
    assert.equal(result.explicit.background, null);
    assert.equal(epsBox(result.explicit.eps), "0 0 120 80");
    assert.deepEqual(result.noCanvas.artboard, [0, 0, 300, 150]);
    assert.equal(result.noCanvas.artboardSource, "default");
    assert.equal(epsBox(result.noCanvas.eps), "0 0 300 150");
    assert.deepEqual(result.partial.artboard, [0, 0, 120, 60]);
    assert.equal(epsBox(result.partial.eps), "0 0 120 60");
    assert.deepEqual(result.styled.artboard, [0, 0, 144, 72]);
    assert.equal(epsBox(result.styled.eps), "0 0 144 72");
    assert.deepEqual(result.outline.artboard, [0, 0, 40, 30]);
    assert.equal(epsBox(result.outline.eps), "0 0 40 30");
    assert.equal(result.outline.background, null);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "fractional and negative viewBox origins normalize to exact zero-origin EPS bounds",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10.25 5.125 100.5 80.25"><path d="M-10.25 5.125 L90.25 85.375" fill="none" stroke="red"/></svg>';
      const tiny =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0.0001 0.0002 0.0003 0.0004"><path d="M0.0001 0.0002 L0.0004 0.0006" fill="none" stroke="red"/></svg>';
      return {
        normal: VectorConverter.convertSvg(source, "fractional.svg", {}),
        tiny: VectorConverter.convertSvg(tiny, "tiny.svg", {}),
      };
    });
    assert.equal(epsBox(result.normal.eps), "0 0 100.5 80.25");
    assert.equal(epsBox(result.normal.eps, "HiResBoundingBox"), "0 0 100.5 80.25");
    assert.equal(epsBox(result.normal.eps, "PageBoundingBox"), "0 0 100.5 80.25");
    assert(result.normal.eps.includes(artboardClip(0, 0, 100.5, 80.25)));
    assert.match(result.normal.eps, /0 80\.25 moveto\n100\.5 0 lineto/);
    assert.equal(epsBox(result.tiny.eps), "0 0 0.0003 0.0004");
    assert.equal(epsBox(result.tiny.eps, "HiResBoundingBox"), "0 0 0.0003 0.0004");
    assert(result.tiny.eps.includes(artboardClip(0, 0, 0.0003, 0.0004)));
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "SVG clipping paths and explicit EPS sizing stay nested inside the artboard clip",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const result = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 100 50"><defs><clipPath id="cut"><rect x="10" y="20" width="25" height="25"/></clipPath></defs><g clip-path="url(#cut)"><path d="M-100 -100 L200 200 Z" fill="red"/></g></svg>';
      return VectorConverter.convertSvg(source, "nested.svg", { targetLong: 200 });
    });
    assert.deepEqual(result.vb, [10, 20, 100, 50]);
    assert.deepEqual(result.artboard, [0, 0, 200, 100]);
    assert.equal(result.W, 200);
    assert.equal(result.H, 100);
    assert.equal(epsBox(result.eps), "0 0 200 100");
    assert.equal(epsBox(result.eps, "HiResBoundingBox"), "0 0 200 100");
    assert(result.eps.includes(artboardClip(0, 0, 200, 100)));
    assert.equal(result.stats.clips, 1);
    assert.equal(psCount(result.eps, "clip"), 1);
    assert.equal(psCount(result.eps, "gsave"), 2);
    assert.equal(psCount(result.eps, "grestore"), 2);
    assert.match(result.eps, /0 100 moveto\n50 100 lineto\n50 50 lineto\n0 50 lineto\nclosepath\nclip/);
    assert.match(result.eps, /-220 340 moveto\n380 -260 lineto/);
    assert.deepEqual(errors, []);
    await context.close();
  },
);

test(
  "the master EPS clip stays active through every group and the final bottom-right band",
  { timeout: 30000 },
  async () => {
    const { page, context, errors } = await open();
    const output = await page.evaluate(() => {
      const source =
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150" viewBox="100 200 400 300" overflow="visible" style="background:#fff"><defs><clipPath id="upper"><rect x="100" y="200" width="200" height="150"/></clipPath><linearGradient id="fade"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><g clip-path="url(#upper)"><path d="M80 180 L550 180 L550 520 L80 520 Z" fill="url(#fade)" stroke="black"/></g><g><path d="M100 300 L500 300 L500 400 L100 400 Z" fill="blue"/></g><g><path d="M100 450 L650 450 L650 700 L100 700 Z" fill="red" stroke="black" stroke-width="2"/></g></svg>';
      return VectorConverter.convertSvg(source, "layers.svg", {});
    });
    const master = "0 0 moveto 400 0 rlineto 0 300 rlineto -400 0 rlineto closepath clip newpath",
      lines = output.eps.split("\n"),
      masterIndex = lines.indexOf(master),
      lastPath = "newpath\n0 50 moveto\n550 50 lineto\n550 -200 lineto\n0 -200 lineto\nclosepath";
    assert.deepEqual(output.artboard, [0, 0, 400, 300]);
    assert.equal(epsBox(output.eps), "0 0 400 300");
    assert.equal(epsBox(output.eps, "HiResBoundingBox"), "0 0 400 300");
    assert.equal(lines.filter((line) => line === master).length, 1);
    assert.equal(lines[masterIndex - 1], "gsave");
    assert.equal(output.eps.split(lastPath).length - 1, 2);
    assert.equal(output.stats.clips, 1);
    assert.equal(output.stats.gradients, 1);

    let depth = 0,
      active = false,
      closedAt = -1;
    const paints = [];
    lines.forEach((line, index) => {
      if (line === "gsave") depth++;
      if (line === master) {
        assert.equal(depth, 1);
        active = true;
      }
      if (/\b(?:fill|eofill|stroke)$/.test(line)) {
        assert(active, `paint at line ${index} is outside the master clip`);
        assert.equal(closedAt, -1, `paint at line ${index} follows master grestore`);
        assert(depth >= 1);
        paints.push({ index, depth, operator: line.match(/\b(?:fill|eofill|stroke)$/)[0] });
      }
      if (line === "grestore") {
        if (depth === 1 && active) closedAt = index;
        depth--;
        assert(depth >= 0);
      }
    });
    assert.equal(depth, 0);
    assert(closedAt > paints[paints.length - 1].index);
    assert.equal(lines[closedAt + 1], "showpage");
    assert.deepEqual(paints.slice(-2).map((paint) => [paint.operator, paint.depth]), [
      ["fill", 1],
      ["stroke", 1],
    ]);
    assert.equal(psCount(output.eps, "gsave"), psCount(output.eps, "grestore"));
    assert.deepEqual(errors, []);
    await context.close();
  },
);
