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
        document.querySelector("#artDimensions").textContent === "400 × 400 px",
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
        () => document.documentElement.scrollWidth <= innerWidth,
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
