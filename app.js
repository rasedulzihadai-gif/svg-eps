(() => {
  "use strict";
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const C = window.VectorConverter;
  const STORAGE = {
    settings: "vectorforge.settings",
    presets: "vectorforge.presets",
    history: "vectorforge.history",
    theme: "vectorforge.theme",
    auto: "vectorforge.auto",
    background: "vectorforge.background",
  };
  const FORMATS = ["eps", "jpg", "png", "svg"];
  const SAMPLE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 40 320 320" width="400" height="400" fill="none">
  <title>Orbit — a little color goes a long way.</title>
  <defs>
    <linearGradient id="mint" x1="64" y1="64" x2="200" y2="200" gradientUnits="userSpaceOnUse"><stop stop-color="#9cf4bf"/><stop offset="1" stop-color="#70dc9c"/></linearGradient>
    <linearGradient id="green" x1="200" y1="64" x2="336" y2="200" gradientUnits="userSpaceOnUse"><stop stop-color="#43c28a"/><stop offset="1" stop-color="#279a70"/></linearGradient>
    <linearGradient id="gold" x1="200" y1="200" x2="336" y2="336" gradientUnits="userSpaceOnUse"><stop stop-color="#f8c97c"/><stop offset="1" stop-color="#eaa34f"/></linearGradient>
    <linearGradient id="coral" x1="64" y1="200" x2="200" y2="336" gradientUnits="userSpaceOnUse"><stop stop-color="#f59180"/><stop offset="1" stop-color="#eb6c62"/></linearGradient>
  </defs>
  <path d="M200 144V64C124.9 64 64 124.9 64 200h80c0-30.9 25.1-56 56-56Z" fill="url(#mint)"/>
  <path d="M256 200h80C336 124.9 275.1 64 200 64v80c30.9 0 56 25.1 56 56Z" fill="url(#green)"/>
  <path d="M200 256v80c75.1 0 136-60.9 136-136h-80c0 30.9-25.1 56-56 56Z" fill="url(#gold)"/>
  <path d="M144 200H64c0 75.1 60.9 136 136 136v-80c-30.9 0-56-25.1-56-56Z" fill="url(#coral)"/>
  <circle cx="72" cy="72" r="10" fill="#eaf4ec"/>
  <circle cx="328" cy="328" r="10" fill="#eaf4ec"/>
  <circle cx="200" cy="200" r="8" fill="#eaf4ec"/>
</svg>`;
  const DEFAULTS = {
    preset: "stock",
    formats: ["eps", "jpg"],
    mode: "rgb",
    hdr: "generic",
    target: 0,
    epsmin: 0.5,
    epsbackground: "auto",
    epscolor: "#000000",
    minpx: 2000,
    minsize: 0,
    unit: "MB",
    transparent: true,
    epspad: true,
    enlarge: true,
    grain: true,
  };
  const BUILTINS = {
    stock: {
      name: "Stock marketplace",
      description: "RGB • EPS + JPG • 2000 px",
      icon: "spark",
      settings: DEFAULTS,
    },
    print: {
      name: "Print ready",
      description: "CMYK • EPS + JPG • 3000 px",
      icon: "layers",
      settings: {
        ...DEFAULTS,
        preset: "print",
        mode: "cmyk",
        epsmin: 0,
        minpx: 3000,
      },
    },
    web: {
      name: "Web & UI",
      description: "RGB • PNG + SVG • 1200 px",
      icon: "code",
      settings: {
        ...DEFAULTS,
        preset: "web",
        formats: ["png", "svg"],
        epsmin: 0,
        minpx: 1200,
      },
    },
  };
  const safeRead = (key, fallback) => {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch (_) {
      return fallback;
    }
  };
  const safeWrite = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* Private browsing can disable storage. */
    }
  };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const files = [],
    selected = new Set();
  let seq = 0,
    activeId = null,
    zoom = 100,
    previewToken = 0,
    codeTimer,
    toastTimer,
    editorTab = "preview",
    maskDraft = null,
    maskBase = null,
    maskExisting = false;
  let conversionQueue = Promise.resolve();
  let history = safeRead(STORAGE.history, []);
  if (!Array.isArray(history)) history = [];
  let customPresets = safeRead(STORAGE.presets, {});
  if (
    !customPresets ||
    typeof customPresets !== "object" ||
    Array.isArray(customPresets)
  )
    customPresets = {};
  let autoConvert = safeRead(STORAGE.auto, true) !== false;
  let background = safeRead(STORAGE.background, "checker");
  if (!["checker", "white", "dark"].includes(background))
    background = "checker";
  let currentSettings = {
    ...copy(DEFAULTS),
    ...(safeRead(STORAGE.settings, {}) || {}),
  };
  let dl = null;

  function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function")
        node.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled" || k === "value")
        node[k] = v;
      else if (v !== false && v !== null && v !== undefined)
        node.setAttribute(k, v === true ? "" : String(v));
    }
    kids.flat().forEach((k) => {
      if (k !== null && k !== undefined && k !== false)
        node.append(k.nodeType ? k : document.createTextNode(String(k)));
    });
    return node;
  }
  function icon(name) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("class", "icon");
    s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", "#i-" + name);
    s.append(u);
    return s;
  }
  function toast(message) {
    const t = $("#toast");
    t.textContent = message;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3400);
  }
  function active() {
    return files.find((f) => f.id === activeId);
  }
  function dimensions(info) {
    return info
      ? `${Math.round(info.width || info.W)} × ${Math.round(info.height || info.H)}`
      : "";
  }
  function previewUrl(text, info) {
    const vb = info.vb,
      scale = Math.min(1, 800 / Math.max(vb[2], vb[3]));
    return C.svgDataUrl(
      text,
      vb,
      Math.max(1, Math.round(vb[2] * scale)),
      Math.max(1, Math.round(vb[3] * scale)),
    );
  }
  function readSettings() {
    const number = (id, fallback) => {
      const n = parseFloat($("#" + id).value);
      return Number.isFinite(n) ? n : fallback;
    };
    const formats = $$(".format-option input:checked").map((i) => i.value);
    return {
      preset: $("#preset").value || "custom",
      formats: formats.length ? formats : ["eps"],
      mode: $("#mode").value,
      hdr: $("#hdr").value,
      target: Math.max(0, number("target", 0)),
      epsmin: Math.min(80, Math.max(0, number("epsmin", 0.5))),
      epsbackground: $("#epsbackground").value || "auto",
      epscolor: $("#epscolor").value || "#000000",
      minpx: Math.min(10000, Math.max(100, Math.round(number("minpx", 2000)))),
      minsize: Math.max(0, number("minsize", 0)),
      unit: $("#unit").value,
      transparent: $("#transparent").checked,
      epspad: $("#epspad").checked,
      enlarge: $("#enlarge").checked,
      grain: $("#grain").checked,
    };
  }
  function readOpts() {
    const s = readSettings();
    return {
      cmyk: s.mode === "cmyk",
      aiHeader: s.hdr === "ai",
      targetLong: s.target,
      minPx: s.minpx,
      minBytes: s.minsize * (s.unit === "MB" ? 1048576 : 1024),
      epsMinBytes: s.epsmin * 1048576,
      epsPad: s.epspad,
      epsBackground: s.epsbackground,
      epsColor: s.epscolor,
      enlarge: s.enlarge,
      grain: s.grain,
      formats: [...s.formats],
      transparent: s.transparent,
    };
  }
  function refreshPresetOptions() {
    const select = $("#preset");
    $$(".custom-option", select).forEach((o) => o.remove());
    Object.entries(customPresets).forEach(([id, p]) => {
      const option = el("option", {
        value: id,
        class: "custom-option",
        text: p.name,
      });
      select.append(option);
    });
  }
  function applySettings(settings, persist = true) {
    const s = { ...copy(DEFAULTS), ...settings };
    if (!Array.isArray(s.formats) || !s.formats.length)
      s.formats = [...DEFAULTS.formats];
    s.formats = s.formats.filter((x) => FORMATS.includes(x));
    if (!s.formats.length) s.formats = [...DEFAULTS.formats];
    currentSettings = copy(s);
    refreshPresetOptions();
    if (![...$("#preset").options].some((o) => o.value === s.preset))
      s.preset = "custom";
    $("#preset").value = s.preset;
    $("#mode").value = s.mode === "cmyk" ? "cmyk" : "rgb";
    $("#hdr").value = s.hdr === "ai" ? "ai" : "generic";
    ["target", "epsmin", "minpx", "minsize"].forEach((id) => {
      $("#" + id).value = s[id];
    });
    $("#unit").value = s.unit === "KB" ? "KB" : "MB";
    $("#epsbackground").value = [
      "auto",
      "transparent",
      "white",
      "black",
      "custom",
    ].includes(s.epsbackground)
      ? s.epsbackground
      : "auto";
    $("#epscolor").value = /^#[0-9a-f]{6}$/i.test(s.epscolor || "")
      ? s.epscolor
      : "#000000";
    ["transparent", "epspad", "enlarge", "grain"].forEach((id) => {
      $("#" + id).checked = !!s[id];
    });
    $$(".format-option input").forEach((i) => {
      i.checked = s.formats.includes(i.value);
    });
    updateMode();
    if (persist) safeWrite(STORAGE.settings, s);
  }
  function updateMode() {
    $$("#modeControl button").forEach((b) => {
      const selected = b.dataset.mode === $("#mode").value;
      b.classList.toggle("active", selected);
      b.setAttribute("aria-pressed", selected);
    });
    $("#epsHint").textContent =
      $("#mode").value === "cmyk"
        ? "CMYK is a simple conversion; stock marketplaces usually require RGB."
        : "0 pt keeps the original SVG size.";
    const custom = $("#epsbackground").value === "custom";
    $("#epsColorField").hidden = !custom;
    $("#epsBackgroundRow").classList.toggle("custom", custom);
    $("#epsColorValue").textContent = $("#epscolor").value.toUpperCase();
  }
  function settingsChanged(custom = true) {
    if (custom) $("#preset").value = "custom";
    currentSettings = readSettings();
    safeWrite(STORAGE.settings, currentSettings);
    updateMode();
  }
  function applyPreset(id) {
    const preset = BUILTINS[id] || customPresets[id];
    if (!preset) return;
    applySettings({ ...copy(preset.settings), preset: id });
    renderPresets();
    toast(preset.name + " preset applied.");
  }
  function renderPresets() {
    const box = $("#presetGrid");
    box.replaceChildren();
    Object.entries({ ...BUILTINS, ...customPresets }).forEach(([id, p]) => {
      const chosen = $("#preset").value === id;
      box.append(
        el(
          "button",
          {
            type: "button",
            class: "preset-tile" + (chosen ? " active" : ""),
            onclick: () => {
              applyPreset(id);
              $("#presetsDialog").close();
            },
          },
          icon(p.icon || "layers"),
          el("strong", { text: p.name }),
          el("small", { text: p.description || "Your saved settings" }),
          chosen && el("span", { text: "✓" }),
        ),
      );
    });
  }
  function openDialog(id) {
    const d = $("#" + id);
    if (!d.open) d.showModal();
    if (id === "presetsDialog") renderPresets();
  }

  function setTheme(theme, persist = true) {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem(STORAGE.theme, theme);
      } catch (_) {}
    }
    const dark = theme === "dark";
    $("#darkTheme").checked = dark;
    $("#themeToggle").setAttribute(
      "aria-label",
      dark ? "Switch to light theme" : "Switch to dark theme",
    );
    $("#themeToggle").replaceChildren(icon(dark ? "sun" : "moon"));
  }
  function setBackground(value) {
    background = value;
    $("#previewPane").classList.remove("checker", "white", "dark");
    $("#previewPane").classList.add(value);
    $$(".background-choice").forEach((b) => {
      const chosen = b.dataset.background === value;
      b.classList.toggle("active", chosen);
      b.setAttribute("aria-pressed", chosen);
    });
    safeWrite(STORAGE.background, value);
  }
  function setZoom(value) {
    zoom = Math.max(25, Math.min(200, value));
    $("#stageArt").style.setProperty("--zoom", zoom / 100);
    $("#zoomReset").textContent = zoom + "%";
    $("#zoomOut").disabled = zoom <= 25;
    $("#zoomIn").disabled = zoom >= 200;
  }
  function toggleExpand(force) {
    const expanded =
      typeof force === "boolean"
        ? force
        : !$("#editorCard").classList.contains("expanded");
    $("#editorCard").classList.toggle("expanded", expanded);
    $("#expandEditor").setAttribute("aria-pressed", expanded);
    $("#expandEditor").title = expanded
      ? "Exit expanded editor"
      : "Expand editor";
    $("#expandEditor").setAttribute("aria-label", $("#expandEditor").title);
  }
  function setTab(tab, focus = false) {
    if (tab === "code" && !$("#maskPanel").hidden) closeMaskPanel(true);
    editorTab = tab;
    const preview = tab === "preview";
    $("#previewPane").hidden = !preview;
    $("#codePane").hidden = preview;
    $("#previewTab").classList.toggle("active", preview);
    $("#codeTab").classList.toggle("active", !preview);
    $("#previewTab").setAttribute("aria-selected", preview);
    $("#codeTab").setAttribute("aria-selected", !preview);
    if (!preview && focus) $("#svgCode").focus();
  }
  function setLines() {
    const lines = $("#svgCode").value.split("\n").length;
    $("#lineNumbers").textContent = Array.from(
      { length: lines },
      (_, i) => i + 1,
    ).join("\n");
    $("#lineNumbers").scrollTop = $("#svgCode").scrollTop;
  }
  function setEditorError(message) {
    $("#stageError").hidden = !message;
    $("#stageError span").textContent = message || "";
    $("#liveLabel").title = message || "Live preview";
    $("#liveLabel").classList.toggle("invalid", !!message);
  }
  function updateMaskButton() {
    const record = active();
    let applied = false;
    if (record) {
      try {
        applied = !!C.getClippingMask(record.source, record.meta?.vb);
      } catch (_) {}
    }
    const open = !$("#maskPanel").hidden;
    $("#maskButton").disabled = !record;
    $("#maskButton").classList.toggle("active", applied || open);
    $("#maskButton").setAttribute("aria-expanded", open);
    $("#maskButton").title = applied ? "Edit clipping mask" : "Clipping mask";
    $("#maskNav").setAttribute("aria-expanded", open);
  }
  function maskViewBox() {
    const record = active();
    return (
      record?.meta?.vb ||
      (record ? C.inspectSvg(record.source).vb : [0, 0, 300, 150])
    );
  }
  function updateMaskControls() {
    if (!maskDraft) return;
    for (const [key, id] of Object.entries({
      x: "maskX",
      y: "maskY",
      width: "maskWidth",
      height: "maskHeight",
      radius: "maskRadius",
    })) {
      const input = $("#" + id),
        value = Math.round(maskDraft[key] * 100) / 100;
      if (input.value === "" || Number(input.value) !== value)
        input.value = value;
    }
    $("#maskInvert").checked = maskDraft.invert;
    $("#maskRadiusField").hidden = maskDraft.shape !== "rounded";
    $$("[data-mask-shape]").forEach((b) => {
      const chosen = b.dataset.maskShape === maskDraft.shape;
      b.classList.toggle("active", chosen);
      b.setAttribute("aria-pressed", chosen);
    });
    $("#removeMask").disabled = !maskExisting;
  }
  function updateMaskOverlay(vb) {
    const overlay = $("#maskOverlay"),
      rect = $("#maskOutlineRect"),
      ellipse = $("#maskOutlineEllipse");
    if (!maskDraft || $("#maskPanel").hidden) {
      overlay.setAttribute("hidden", "");
      return;
    }
    overlay.setAttribute("viewBox", vb.join(" "));
    overlay.removeAttribute("hidden");
    const round = maskDraft.shape === "ellipse";
    rect.toggleAttribute("hidden", round);
    ellipse.toggleAttribute("hidden", !round);
    if (round) {
      ellipse.setAttribute("cx", maskDraft.x + maskDraft.width / 2);
      ellipse.setAttribute("cy", maskDraft.y + maskDraft.height / 2);
      ellipse.setAttribute("rx", maskDraft.width / 2);
      ellipse.setAttribute("ry", maskDraft.height / 2);
    } else {
      rect.setAttribute("x", maskDraft.x);
      rect.setAttribute("y", maskDraft.y);
      rect.setAttribute("width", maskDraft.width);
      rect.setAttribute("height", maskDraft.height);
      rect.setAttribute(
        "rx",
        maskDraft.shape === "rounded" ? maskDraft.radius : 0,
      );
      rect.setAttribute(
        "ry",
        maskDraft.shape === "rounded" ? maskDraft.radius : 0,
      );
    }
  }
  function showMaskPreview() {
    if (!maskDraft || !maskBase) return;
    try {
      const vb = maskViewBox(),
        source = C.applyClippingMask(maskBase, maskDraft, vb);
      $("#artImage").src = previewUrl(source, { vb });
      $("#artImage").hidden = false;
      $("#stageArt").hidden = false;
      $("#stageEmpty").hidden = true;
      setEditorError("");
      $("#liveLabel").title = "Clipping mask preview";
      updateMaskOverlay(vb);
    } catch (e) {
      $("#maskOverlay").setAttribute("hidden", "");
      setEditorError(e.message || "The clipping mask could not be previewed.");
    }
  }
  function openMaskPanel() {
    flushEditor();
    const record = active();
    if (!record) {
      toast("Add SVG artwork before creating a clipping mask.");
      return;
    }
    if (!$("#maskPanel").hidden) {
      closeMaskPanel(true);
      return;
    }
    try {
      const meta = C.inspectSvg(record.source),
        existing = C.getClippingMask(record.source, meta.vb);
      maskBase = record.source;
      maskExisting = !!existing;
      maskDraft = C.maskOptions(existing || {}, meta.vb);
      $("#maskPanel").hidden = false;
      setTab("preview");
      updateMaskControls();
      updateMaskButton();
      showMaskPreview();
      $("#maskPanel").focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 520px)").matches)
        $("#editorCard").scrollIntoView({ block: "start", behavior: "auto" });
    } catch (e) {
      toast(e.message || "This SVG cannot be masked.");
    }
  }
  function closeMaskPanel(restore = true, focus = false) {
    if ($("#maskPanel").hidden) return;
    $("#maskPanel").hidden = true;
    $("#maskOverlay").setAttribute("hidden", "");
    maskDraft = null;
    maskBase = null;
    maskExisting = false;
    updateMaskButton();
    if (restore) updatePreview();
    if (focus) $("#maskButton").focus({ preventScroll: true });
  }
  function updateMaskDraft(key, value) {
    if (!maskDraft) return;
    maskDraft = C.maskOptions({ ...maskDraft, [key]: value }, maskViewBox());
    updateMaskControls();
    showMaskPreview();
  }
  function applyMask() {
    if (!maskDraft || !maskBase) return;
    try {
      const source = C.applyClippingMask(maskBase, maskDraft, maskViewBox());
      closeMaskPanel(false);
      markEdited(source);
      $("#svgCode").value = source;
      setLines();
      updateMaskButton();
      toast("Clipping mask applied.");
    } catch (e) {
      toast(e.message || "Could not apply the clipping mask.");
    }
  }
  function removeMask() {
    const record = active();
    if (!record) return;
    try {
      const source = C.removeClippingMask(record.source);
      closeMaskPanel(false);
      markEdited(source);
      $("#svgCode").value = source;
      setLines();
      updateMaskButton();
      toast("Clipping mask removed.");
    } catch (e) {
      toast(e.message || "Could not remove the clipping mask.");
    }
  }
  function updatePreview() {
    const record = active(),
      token = ++previewToken;
    $("#stageEmpty").hidden = !!record;
    $("#stageArt").hidden = !record;
    $("#artImage").hidden = !record;
    $("#copySvg").disabled = !record;
    $("#downloadSvg").disabled = !record;
    $("#resetCode").disabled = !record;
    updateMaskButton();
    if (!record) {
      $("#editorName").textContent = "No artwork selected";
      $("#editorSub").textContent = "Add an SVG to get started";
      $("#artDimensions").textContent = "—";
      setEditorError("");
      return;
    }
    $("#editorName").textContent = record.name;
    $("#editorSub").textContent = record.dirty
      ? "Edited locally"
      : record.sample
        ? "Sample artwork"
        : "Local file";
    $("#artImage").alt = "Preview of " + record.name;
    try {
      const meta = C.inspectSvg(record.source);
      record.meta = meta;
      if (record.sample) record.size = new Blob([record.source]).size;
      $("#artDimensions").textContent = dimensions(meta) + " px";
      $("#stageArt").hidden = false;
      $("#artImage").hidden = false;
      setEditorError("");
      const src = previewUrl(record.source, meta);
      record.thumb = src;
      $("#artImage").src = src;
      $("#artImage").onload = () => {
        if (token === previewToken) setEditorError("");
      };
      $("#artImage").onerror = () => {
        if (token === previewToken)
          setEditorError("The browser could not render this SVG.");
      };
    } catch (e) {
      record.meta = null;
      $("#artDimensions").textContent = "—";
      $("#artImage").hidden = true;
      setEditorError(e.message || "This SVG could not be previewed.");
    }
    if (maskDraft && !$("#maskPanel").hidden) showMaskPreview();
  }
  function setActive(id, focusCode = false) {
    closeMaskPanel(false);
    activeId = id;
    const record = active();
    $("#svgCode").value = record ? record.source : "";
    setLines();
    setZoom(100);
    updatePreview();
    renderQueue();
    if (focusCode) setTab("code", true);
  }
  function markEdited(source) {
    const record = active();
    if (!record || source === record.source) return;
    record.source = source;
    record.dirty = source !== record.original;
    record.status = "ready";
    record.error = "";
    record.outputs = {};
    record.info = null;
    record.notes = [];
    record.size = new Blob([source]).size;
    updatePreview();
    renderQueue();
  }

  function createRecord(name, source, sample = false, size) {
    const record = {
      id: ++seq,
      name,
      source,
      original: source,
      sample,
      size: size || new Blob([source]).size,
      status: "ready",
      outputs: {},
      notes: [],
      dirty: false,
    };
    try {
      record.meta = C.inspectSvg(source);
      record.thumb = previewUrl(source, record.meta);
    } catch (_) {}
    return record;
  }
  function addSample() {
    if (files.some((f) => f.sample)) {
      setActive(files.find((f) => f.sample).id);
      return;
    }
    const record = createRecord("orbit-mark.svg", SAMPLE, true);
    files.push(record);
    setActive(record.id);
  }
  async function handleFiles(list) {
    const incoming = [...list],
      valid = incoming.filter(
        (f) => /\.svg$/i.test(f.name) || f.type === "image/svg+xml",
      );
    if (!valid.length) {
      toast("Please choose .svg files.");
      return;
    }
    if (incoming.length !== valid.length)
      toast(
        incoming.length -
          valid.length +
          " unsupported file(s) skipped. SVG files only.",
      );
    const samples = files.filter((f) => f.sample);
    samples.forEach((r) => {
      selected.delete(r.id);
      files.splice(files.indexOf(r), 1);
    });
    const records = [];
    for (const file of valid) {
      const source = await file.text();
      const record = createRecord(file.name, source, false, file.size);
      files.push(record);
      records.push(record);
    }
    setActive(records[0].id);
    if (autoConvert) convertFiles(records);
  }
  function clearQueue() {
    if (files.some((f) => f.status === "busy")) {
      toast("Wait for the current conversion to finish.");
      return;
    }
    files.length = 0;
    selected.clear();
    activeId = null;
    setActive(null);
  }
  function removeFile(id) {
    const index = files.findIndex((f) => f.id === id);
    if (index < 0) return;
    if (files[index].status === "busy") {
      toast("Wait for this file to finish converting.");
      return;
    }
    files.splice(index, 1);
    selected.delete(id);
    if (id === activeId)
      setActive(files[Math.min(index, files.length - 1)]?.id || null);
    else renderQueue();
  }

  async function convertRecord(record, opts) {
    record.status = "busy";
    record.error = "";
    record.notes = [];
    record.outputs = {};
    record.opts = copy(opts);
    renderQueue();
    try {
      const meta = C.inspectSvg(record.source);
      record.meta = meta;
      let info = {
        W: meta.width,
        H: meta.height,
        vb: meta.vb,
        stats: { shapes: meta.shapes, gradients: meta.gradients },
        warnings: [],
      };
      if (opts.formats.includes("eps"))
        info = C.convertSvg(record.source, record.name, opts);
      record.info = info;
      const raster =
        opts.formats.includes("jpg") ||
        opts.formats.includes("png") ||
        (opts.formats.includes("eps") && opts.epsPad && opts.epsMinBytes > 0);
      let pv = null;
      if (raster) {
        pv = await C.makePreview(record.source, info, {
          ...opts,
          minBytes: opts.formats.includes("jpg") ? opts.minBytes : 0,
        });
        record.pw = pv.pw;
        record.ph = pv.ph;
        if (opts.formats.includes("jpg")) record.notes.push(...pv.notes);
      }
      if (opts.formats.includes("eps")) {
        let text = info.eps;
        if (opts.epsPad && opts.epsMinBytes && pv) {
          const target = Math.min(
            80 * 1048576,
            Math.ceil(opts.epsMinBytes * 1.05),
          );
          let previewCanvas = pv.canvas;
          if (
            opts.epsBackground &&
            opts.epsBackground !== "auto" &&
            text.length < target
          )
            previewCanvas = await C.renderCanvas(
              record.source,
              info.vb,
              pv.pw,
              pv.ph,
              null,
              true,
            );
          const ep = C.addEpsPreview(
            text,
            previewCanvas,
            info,
            target,
            info.background,
          );
          text = ep.eps;
          if (ep.added)
            record.notes.push(
              "EPS preview bitmap embedded (" + ep.pw + "×" + ep.ph + " gray).",
            );
          if (new Blob([text]).size < opts.epsMinBytes)
            record.notes.push("The EPS minimum size could not be reached.");
        } else if (opts.epsMinBytes && new Blob([text]).size < opts.epsMinBytes)
          record.notes.push(
            "The EPS is smaller than the requested minimum; enable preview embedding in Advanced options.",
          );
        record.outputs.eps = new Blob([text], {
          type: "application/postscript",
        });
      }
      if (opts.formats.includes("jpg") && pv) record.outputs.jpg = pv.blob;
      if (opts.formats.includes("png") && pv) {
        const canvas = opts.transparent
          ? await C.renderCanvas(record.source, info.vb, pv.pw, pv.ph, null)
          : pv.canvas;
        record.outputs.png = await C.canvasPng(canvas);
      }
      if (opts.formats.includes("svg"))
        record.outputs.svg = new Blob([record.source], {
          type: "image/svg+xml",
        });
      record.thumb = previewUrl(record.source, meta);
      record.status = "ok";
      record.convertedAt = Date.now();
      addHistory(record, "ok");
    } catch (e) {
      record.status = "error";
      record.error = e && e.message ? e.message : String(e);
      addHistory(record, "error");
    }
    renderQueue();
    if (activeId === record.id) updatePreview();
  }
  function flushEditor() {
    const record = active();
    if (record && $("#svgCode").value !== record.source) {
      clearTimeout(codeTimer);
      markEdited($("#svgCode").value);
    }
  }
  function convertFiles(records) {
    flushEditor();
    const targets = records.filter((r) => r.status !== "busy");
    if (!targets.length) return conversionQueue;
    const opts = readOpts();
    conversionQueue = conversionQueue
      .catch(() => {})
      .then(async () => {
        for (const record of targets) {
          if (!files.includes(record)) continue;
          await convertRecord(record, opts);
        }
        const successful = targets.filter((r) => r.status === "ok").length,
          failed = targets.filter((r) => r.status === "error").length;
        if (failed)
          toast(
            successful
              ? `${successful} converted; ${failed} need attention.`
              : "Conversion failed. See the file for details.",
          );
        else
          toast(
            successful === 1
              ? targets[0].name + " is ready to download."
              : `${successful} files are ready to download.`,
          );
      });
    return conversionQueue;
  }
  function conversionTargets() {
    const chosen = selected.size
      ? files.filter((f) => selected.has(f.id))
      : files;
    return chosen.filter((f) => f.status !== "busy");
  }

  function fileStatus(record) {
    const status = record.status;
    const labels = {
      ready: "Ready to convert",
      busy: "Converting…",
      ok: "Converted",
      error: "Error",
    };
    return el(
      "span",
      { class: "status-pill " + status, title: record.error || "" },
      el("i"),
      labels[status],
    );
  }
  function fileRow(record) {
    const selectedFile = selected.has(record.id),
      current = record.id === activeId;
    const thumb = record.thumb
      ? el("img", { src: record.thumb, alt: "" })
      : icon("file");
    const name = el(
      "button",
      {
        class: "file-open",
        type: "button",
        onclick: () => setActive(record.id),
        title: "Preview " + record.name,
      },
      el("span", { class: "file-thumb" }, thumb),
      el(
        "span",
        { class: "file-main-text" },
        el("strong", { text: record.name }),
        el("small", {
          text: record.dirty
            ? "Edited locally"
            : record.sample
              ? "Sample artwork"
              : "SVG artwork",
        }),
      ),
    );
    const select = el("input", {
      type: "checkbox",
      class: "file-select",
      checked: selectedFile,
      "aria-label": "Select " + record.name,
      onchange: (e) => {
        e.target.checked ? selected.add(record.id) : selected.delete(record.id);
        renderQueue();
      },
    });
    const menu = el(
      "details",
      { class: "file-menu" },
      el(
        "summary",
        {
          title: "More options",
          "aria-label": "More options for " + record.name,
        },
        icon("more"),
      ),
      el(
        "div",
        { class: "file-menu-content" },
        el("button", {
          type: "button",
          onclick: () => {
            setActive(record.id, true);
            menu.open = false;
          },
          text: "Edit SVG",
        }),
        record.status === "ok" &&
          Object.keys(record.outputs).map((format) =>
            el("button", {
              type: "button",
              onclick: () => {
                downloadRecord(record, format);
                menu.open = false;
              },
              text: "Download " + format.toUpperCase(),
            }),
          ),
        record.status === "error" &&
          el("button", {
            type: "button",
            onclick: () => {
              convertFiles([record]);
              menu.open = false;
            },
            text: "Retry conversion",
          }),
        el("button", {
          type: "button",
          class: "danger",
          onclick: () => removeFile(record.id),
          text: "Remove file",
        }),
      ),
    );
    const row = el(
      "div",
      {
        class: "file-row" + (current ? " active" : ""),
        "data-file-id": record.id,
      },
      el("div", { class: "file-main" }, select, name),
      fileStatus(record),
      el(
        "div",
        { class: "file-size", title: record.error || "" },
        el("span", {
          text:
            record.status === "ok" && record.outputs.eps
              ? C.fmtBytes(record.outputs.eps.size) + " EPS"
              : C.fmtBytes(record.size),
        }),
        el("small", {
          text: record.meta
            ? dimensions(record.meta) + " px"
            : record.status === "error"
              ? "Invalid artwork"
              : "—",
        }),
      ),
      el(
        "div",
        { class: "file-actions" },
        record.status === "ok"
          ? el(
              "button",
              {
                type: "button",
                class: "button secondary file-download",
                onclick: () => downloadRecord(record),
                title: "Download " + record.name,
              },
              icon("download"),
              "Download",
            )
          : record.status === "error"
            ? el(
                "button",
                {
                  type: "button",
                  class: "icon-button",
                  onclick: () => convertFiles([record]),
                  title: "Retry conversion",
                  "aria-label": "Retry " + record.name,
                },
                icon("refresh"),
              )
            : el(
                "button",
                {
                  type: "button",
                  class: "icon-button",
                  onclick: () => convertFiles([record]),
                  title: "Convert " + record.name,
                  "aria-label": "Convert " + record.name,
                  disabled: record.status === "busy",
                },
                icon("arrow"),
              ),
        menu,
      ),
    );
    if (record.status === "error")
      row.append(
        el("div", { class: "file-warning error", text: record.error }),
      );
    else if (
      record.status === "ok" &&
      (record.info?.warnings.length || record.notes.length)
    )
      row.append(
        el("div", {
          class:
            "file-warning" + (record.info?.warnings.length ? " warning" : ""),
          text:
            (record.info?.warnings.length ? "⚠ " : "ℹ ") +
            [...(record.info?.warnings || []), ...record.notes].join(" · "),
        }),
      );
    return row;
  }
  function visibleFiles() {
    const search = $("#queueSearch").value.trim().toLowerCase(),
      filter = $("#queueFilter").value;
    return files.filter(
      (f) =>
        (!search || f.name.toLowerCase().includes(search)) &&
        (filter === "all" || f.status === filter),
    );
  }
  function renderQueue() {
    const list = $("#queueList");
    list.replaceChildren();
    const visible = visibleFiles();
    if (!visible.length)
      list.append(
        el(
          "div",
          { class: "queue-empty" },
          icon(files.length ? "search" : "folder"),
          files.length
            ? "No files match your search."
            : "No files yet. Drop in SVGs to get started.",
        ),
      );
    else visible.forEach((r) => list.append(fileRow(r)));
    $("#queueCount").textContent = files.length;
    const ready = files.filter((f) => f.status === "ok").length;
    $("#queueSummary").textContent = files.length
      ? `${files.length} ${files.length === 1 ? "file" : "files"} • ${ready} converted`
      : "Your files, all in one place.";
    const checked = visible.filter((f) => selected.has(f.id)).length;
    $("#selectAll").checked = visible.length > 0 && checked === visible.length;
    $("#selectAll").indeterminate = checked > 0 && checked < visible.length;
    $("#selectAll").disabled = !visible.length;
    const targets = selected.size
      ? files.filter((f) => selected.has(f.id) && f.status === "ok")
      : files.filter((f) => f.status === "ok");
    $("#downloadAll").disabled = !targets.length;
    $("#downloadAll span").textContent = selected.size
      ? `Download selected (${targets.length})`
      : "Download all";
    const converting = files.some((f) => f.status === "busy"),
      convertTargets = conversionTargets();
    $("#convertButton").disabled = converting || !convertTargets.length;
    const n = convertTargets.length;
    $("#convertLabel").textContent = converting
      ? "Converting…"
      : !n
        ? "Add files to convert"
        : convertTargets.every((f) => f.status === "ok")
          ? `Reconvert ${n} ${n === 1 ? "file" : "files"}`
          : `Convert ${n} ${n === 1 ? "file" : "files"}`;
    $("#clearQueue").disabled = !files.length || converting;
    $("#newProject").disabled = converting;
  }

  async function saveBlob(filename, blob) {
    if (dl) {
      try {
        await dl.save({ filename, data: blob });
        return true;
      } catch (e) {
        if (e && e.code === "declined") return false;
        toast("Could not save: " + (e.message || "unknown error"));
        return false;
      }
    }
    const a = document.createElement("a"),
      url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }
  async function downloadRecord(record, format) {
    if (!record || record.status !== "ok") {
      toast("Convert this file before downloading.");
      return;
    }
    const outputs = record.outputs,
      formats = Object.keys(outputs),
      selectedFormat = format || (formats.length === 1 ? formats[0] : null);
    try {
      if (selectedFormat && outputs[selectedFormat])
        await saveBlob(
          C.baseName(record.name) + "." + selectedFormat,
          outputs[selectedFormat],
        );
      else
        await saveBlob(
          C.baseName(record.name) + ".zip",
          await C.zipOf([record]),
        );
    } catch (e) {
      toast(e.message || "Download failed.");
    }
  }
  async function downloadAll() {
    const ready = selected.size
      ? files.filter((f) => selected.has(f.id) && f.status === "ok")
      : files.filter((f) => f.status === "ok");
    if (!ready.length) return;
    try {
      if (ready.length === 1) await downloadRecord(ready[0]);
      else await saveBlob("vectorforge-export.zip", await C.zipOf(ready));
    } catch (e) {
      toast(e.message || "Download failed.");
    }
  }
  async function copySvg() {
    flushEditor();
    const record = active();
    if (!record) return;
    let fallback;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText)
        await navigator.clipboard.writeText(record.source);
      else {
        fallback = document.createElement("textarea");
        fallback.value = record.source;
        fallback.style.position = "fixed";
        fallback.style.opacity = "0";
        document.body.append(fallback);
        fallback.select();
        if (!document.execCommand("copy")) throw new Error();
      }
      toast("SVG copied to clipboard.");
    } catch (_) {
      toast(
        "Could not copy automatically. Select the code and copy it manually.",
      );
    } finally {
      fallback?.remove();
    }
  }
  function downloadSvg() {
    flushEditor();
    const record = active();
    if (record)
      saveBlob(
        C.baseName(record.name) + ".svg",
        new Blob([record.source], { type: "image/svg+xml" }),
      );
  }

  function addHistory(record, status) {
    const entry = {
      id: String(Date.now()) + "-" + record.id,
      name: record.name,
      status,
      date: Date.now(),
      size: record.size,
      dimensions: record.meta ? dimensions(record.meta) : "",
      source: record.source.length <= 150000 ? record.source : null,
      formats: record.opts?.formats || [],
    };
    history.unshift(entry);
    history = history.slice(0, 30);
    safeWrite(STORAGE.history, history);
    renderHistory();
  }
  function clearHistory() {
    history = [];
    safeWrite(STORAGE.history, history);
    renderHistory();
    toast("Conversion history cleared.");
  }
  function renderHistory() {
    $("#historyCount").textContent =
      history.length > 99 ? "99+" : history.length;
    $("#historyTotal").textContent = history.length;
    $("#historySuccess").textContent = history.filter(
      (h) => h.status === "ok",
    ).length;
    $("#historyErrors").textContent = history.filter(
      (h) => h.status === "error",
    ).length;
    $("#clearHistory").disabled = !history.length;
    const box = $("#historyList");
    box.replaceChildren();
    if (!history.length) {
      box.append(
        el(
          "div",
          { class: "history-empty" },
          icon("history"),
          el("strong", { text: "A fresh start looks good on you." }),
          el("span", {
            text: "Your converted files will show up here. No account needed.",
          }),
        ),
      );
      return;
    }
    history.forEach((h) =>
      box.append(
        el(
          "div",
          { class: "history-row" },
          el(
            "div",
            {},
            el("strong", { text: h.name }),
            el("small", {
              text:
                [
                  h.dimensions ? h.dimensions + " px" : "",
                  h.formats?.join(", ").toUpperCase(),
                ]
                  .filter(Boolean)
                  .join(" • ") || "SVG artwork",
            }),
          ),
          el(
            "span",
            { class: "status-pill " + (h.status === "ok" ? "ok" : "error") },
            el("i"),
            h.status === "ok" ? "Converted" : "Error",
          ),
          el("time", {
            text: new Date(h.date).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          }),
          el("button", {
            type: "button",
            class: "button secondary",
            disabled: !h.source,
            onclick: () => {
              const record = createRecord(h.name, h.source);
              if (files.some((f) => f.sample)) {
                const samples = files.filter((f) => f.sample);
                samples.forEach((r) => {
                  selected.delete(r.id);
                  files.splice(files.indexOf(r), 1);
                });
              }
              files.push(record);
              openPage("workspace");
              setActive(record.id);
              toast("Opened " + h.name + " in the editor.");
            },
            text: h.source ? "Reopen" : "Unavailable",
          }),
        ),
      ),
    );
  }
  function openPage(page) {
    const historyPage = page === "history";
    if (historyPage) closeMaskPanel(true);
    $("#workspacePage").hidden = historyPage;
    $("#historyPage").hidden = !historyPage;
    $("#workspaceNav").classList.toggle("active", !historyPage);
    $("#historyNav").classList.toggle("active", historyPage);
    $("#workspaceNav").toggleAttribute("aria-current", !historyPage);
    $("#historyNav").toggleAttribute("aria-current", historyPage);
    if (!historyPage) $("#workspaceNav").setAttribute("aria-current", "page");
    else $("#historyNav").setAttribute("aria-current", "page");
    $("#breadcrumbCurrent").textContent = historyPage
      ? "History"
      : "SVG converter";
    if (historyPage) renderHistory();
  }

  $("#browseButton").addEventListener("click", (e) => {
    e.stopPropagation();
    $("#file").click();
  });
  $("#drop").addEventListener("click", (e) => {
    if (e.target !== $("#file")) $("#file").click();
  });
  $("#drop").addEventListener("keydown", (e) => {
    if (e.target === $("#drop") && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      $("#file").click();
    }
  });
  $("#file").addEventListener("change", () => {
    handleFiles($("#file").files);
    $("#file").value = "";
  });
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (e.dataTransfer?.types.includes("Files")) {
      e.preventDefault();
      dragDepth++;
      $("#drop").classList.add("over");
    }
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    if (e.dataTransfer?.types.includes("Files")) {
      dragDepth--;
      if (dragDepth <= 0) $("#drop").classList.remove("over");
    }
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    $("#drop").classList.remove("over");
    if (e.dataTransfer?.files.length) handleFiles(e.dataTransfer.files);
  });
  window.addEventListener("paste", (e) => {
    if (e.target.matches("input, textarea, [contenteditable]")) return;
    const text = e.clipboardData?.getData("text/plain");
    if (text && /<svg[\s>]/i.test(text)) {
      const record = createRecord("pasted-artwork.svg", text);
      if (files.some((f) => f.sample)) {
        files
          .filter((f) => f.sample)
          .forEach((r) => {
            selected.delete(r.id);
            files.splice(files.indexOf(r), 1);
          });
      }
      files.push(record);
      openPage("workspace");
      setActive(record.id);
      toast("SVG pasted into the editor.");
    }
  });
  $("#svgCode").addEventListener("input", () => {
    setLines();
    clearTimeout(codeTimer);
    codeTimer = setTimeout(() => markEdited($("#svgCode").value), 250);
  });
  $("#svgCode").addEventListener("scroll", () => {
    $("#lineNumbers").scrollTop = $("#svgCode").scrollTop;
  });
  $("#resetCode").addEventListener("click", () => {
    const record = active();
    if (record) {
      clearTimeout(codeTimer);
      $("#svgCode").value = record.original;
      setLines();
      markEdited(record.original);
      toast("SVG reset to its original version.");
    }
  });
  $("#previewTab").addEventListener("click", () => setTab("preview"));
  $("#codeTab").addEventListener("click", () => setTab("code"));
  [$("#previewTab"), $("#codeTab")].forEach((b) =>
    b.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const tab = editorTab === "preview" ? "code" : "preview";
        setTab(tab);
        $("#" + tab + "Tab").focus();
      }
    }),
  );
  $("#editorNav").addEventListener("click", () => {
    openPage("workspace");
    setTab("code", true);
  });
  $("#maskButton").addEventListener("click", openMaskPanel);
  $("#maskNav").addEventListener("click", () => {
    openPage("workspace");
    if (!active()) addSample();
    openMaskPanel();
  });
  $("#closeMask").addEventListener("click", () => closeMaskPanel(true, true));
  $("#applyMask").addEventListener("click", applyMask);
  $("#removeMask").addEventListener("click", removeMask);
  $("#resetMask").addEventListener("click", () => {
    maskDraft = C.maskOptions({}, maskViewBox());
    updateMaskControls();
    showMaskPreview();
  });
  $$("[data-mask-shape]").forEach((b) =>
    b.addEventListener("click", () =>
      updateMaskDraft("shape", b.dataset.maskShape),
    ),
  );
  for (const [key, id] of Object.entries({
    x: "maskX",
    y: "maskY",
    width: "maskWidth",
    height: "maskHeight",
    radius: "maskRadius",
  })) {
    $("#" + id).addEventListener("input", (e) => {
      const n = Number(e.target.value);
      if (
        e.target.value !== "" &&
        Number.isFinite(n) &&
        ((key !== "width" && key !== "height") || n > 0)
      )
        updateMaskDraft(key, n);
    });
    $("#" + id).addEventListener("blur", (e) => {
      if (maskDraft) e.target.value = Math.round(maskDraft[key] * 100) / 100;
    });
  }
  $("#maskInvert").addEventListener("change", (e) =>
    updateMaskDraft("invert", e.target.checked),
  );
  document.addEventListener("click", (e) => {
    if (
      !$("#maskPanel").hidden &&
      !$("#maskPanel").contains(e.target) &&
      !$("#maskButton").contains(e.target) &&
      !$("#maskNav").contains(e.target) &&
      !$("#previewPane").contains(e.target) &&
      !$(".editor-footer").contains(e.target) &&
      !$("#expandEditor").contains(e.target)
    )
      closeMaskPanel(true);
  });
  $("#expandEditor").addEventListener("click", () => toggleExpand());
  $("#zoomOut").addEventListener("click", () => setZoom(zoom - 25));
  $("#zoomIn").addEventListener("click", () => setZoom(zoom + 25));
  $("#zoomReset").addEventListener("click", () => setZoom(100));
  $("#fitPreview").addEventListener("click", () => setZoom(100));
  $$(".background-choice").forEach((b) =>
    b.addEventListener("click", () => setBackground(b.dataset.background)),
  );
  $("#copySvg").addEventListener("click", copySvg);
  $("#downloadSvg").addEventListener("click", downloadSvg);
  $("#loadSample").addEventListener("click", addSample);
  $("#newProject").addEventListener("click", () => {
    clearQueue();
    toast("New project ready. Add SVGs to get started.");
  });
  $("#convertButton").addEventListener("click", () =>
    convertFiles(conversionTargets()),
  );
  $("#downloadAll").addEventListener("click", downloadAll);
  $("#clearQueue").addEventListener("click", clearQueue);
  $("#queueSearch").addEventListener("input", renderQueue);
  $("#queueFilter").addEventListener("change", renderQueue);
  $("#selectAll").addEventListener("change", (e) => {
    visibleFiles().forEach((r) =>
      e.target.checked ? selected.add(r.id) : selected.delete(r.id),
    );
    renderQueue();
  });
  $("#preset").addEventListener("change", () => {
    if ($("#preset").value === "custom") settingsChanged();
    else applyPreset($("#preset").value);
  });
  $("#resetSettings").addEventListener("click", () => {
    applyPreset("stock");
    toast("Export settings reset.");
  });
  $("#managePresets").addEventListener("click", () =>
    openDialog("presetsDialog"),
  );
  $("#presetsNav").addEventListener("click", () => openDialog("presetsDialog"));
  $("#savePresetForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("#presetName").value.trim();
    if (!name) return;
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const id = "custom-" + (slug || Date.now());
    if (Object.keys(customPresets).length >= 12 && !customPresets[id]) {
      toast("You can save up to 12 custom presets.");
      return;
    }
    customPresets[id] = {
      name,
      description: "Your saved settings",
      icon: "sliders",
      settings: { ...readSettings(), preset: id },
    };
    safeWrite(STORAGE.presets, customPresets);
    applySettings(customPresets[id].settings);
    renderPresets();
    $("#presetName").value = "";
    toast("Preset saved: " + name);
  });
  $$("#modeControl button").forEach((b) =>
    b.addEventListener("click", () => {
      $("#mode").value = b.dataset.mode;
      settingsChanged();
    }),
  );
  [
    "hdr",
    "target",
    "epsmin",
    "epsbackground",
    "epscolor",
    "minpx",
    "minsize",
    "unit",
    "transparent",
    "epspad",
    "enlarge",
    "grain",
  ].forEach((id) => {
    $("#" + id).addEventListener(
      id === "hdr" ||
        id === "unit" ||
        id === "epsbackground" ||
        $("#" + id).type === "checkbox"
        ? "change"
        : "input",
      () => settingsChanged(),
    );
  });
  $$(".format-option input").forEach((i) =>
    i.addEventListener("change", () => {
      if (!$(".format-option input:checked")) {
        i.checked = true;
        toast("Choose at least one output format.");
        return;
      }
      settingsChanged();
    }),
  );
  $("#workspaceNav").addEventListener("click", () => openPage("workspace"));
  $(".brand").addEventListener("click", (e) => {
    e.preventDefault();
    openPage("workspace");
  });
  $("#historyNav").addEventListener("click", () => openPage("history"));
  $("#clearHistory").addEventListener("click", clearHistory);
  $("#settingsClearHistory").addEventListener("click", clearHistory);
  ["guideNav", "topHelp"].forEach((id) =>
    $("#" + id).addEventListener("click", () => openDialog("helpDialog")),
  );
  ["settingsNav", "mobileSettings"].forEach((id) =>
    $("#" + id).addEventListener("click", () => openDialog("settingsDialog")),
  );
  $$("[data-close]").forEach((b) =>
    b.addEventListener("click", () => $("#" + b.dataset.close).close()),
  );
  $$("dialog").forEach((d) =>
    d.addEventListener("click", (e) => {
      if (e.target === d) {
        const r = d.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          d.close();
      }
    }),
  );
  $("#themeToggle").addEventListener("click", () =>
    setTheme(
      document.documentElement.dataset.theme === "dark" ? "light" : "dark",
    ),
  );
  $("#darkTheme").addEventListener("change", (e) =>
    setTheme(e.target.checked ? "dark" : "light"),
  );
  $("#autoConvert").checked = autoConvert;
  $("#autoConvert").addEventListener("change", (e) => {
    autoConvert = e.target.checked;
    safeWrite(STORAGE.auto, autoConvert);
  });
  window.addEventListener("keydown", (e) => {
    const typing = e.target.matches("input,textarea,select,[contenteditable]");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
      e.preventDefault();
      $("#file").click();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      convertFiles(conversionTargets());
    } else if (e.key === "?" && !typing) {
      e.preventDefault();
      openDialog("helpDialog");
    } else if (e.key === "Escape") {
      if (!$("#maskPanel").hidden) closeMaskPanel(true, true);
      else if (
        !$("dialog[open]") &&
        $("#editorCard").classList.contains("expanded")
      )
        toggleExpand(false);
    }
  });

  applySettings(currentSettings, false);
  setTheme(document.documentElement.dataset.theme || "dark", false);
  setBackground(background);
  setZoom(100);
  renderHistory();
  addSample();
  openPage("workspace");
  (async () => {
    try {
      if (window.claude?.use) dl = await window.claude.use("downloads");
    } catch (_) {
      dl = null;
    }
  })();
})();
