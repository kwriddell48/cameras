(function () {
  const gridEl = document.getElementById("grid");
  const backBtn = document.getElementById("back-btn");
  const singleTitle = document.getElementById("single-title");
  const errorEl = document.getElementById("error");

  let cameras = [];
  let activeId = null;
  const FETCH_URL = "/config/public.json";
  const MAX_RETRIES = 3;
  const RETRY_DELAY_MS = 2000;
  const DEBUG = true;

  function debug(...args) {
    if (DEBUG) console.log("[app.js]", ...args);
  }

  debug("loaded");

  // ── Error banner ──────────────────────────────────────────────────────────

  function showError(message, retryFn = null) {
    debug("error:", message);
    errorEl.innerHTML = "";
    const text = document.createElement("span");
    text.textContent = message;
    errorEl.appendChild(text);

    if (retryFn) {
      const btn = document.createElement("button");
      btn.textContent = "Retry";
      btn.style.cssText =
        "margin-left:1rem;padding:0.25rem 0.75rem;border:1px solid #7a3030;" +
        "border-radius:4px;background:#5a2a2a;color:#ffb4b4;cursor:pointer;font-size:0.85rem;";
      btn.addEventListener("click", () => {
        errorEl.classList.add("hidden");
        retryFn();
      });
      errorEl.appendChild(btn);
    }

    errorEl.classList.remove("hidden");
  }

  function clearError() {
    errorEl.classList.add("hidden");
    errorEl.innerHTML = "";
  }

  // ── Loading skeleton ──────────────────────────────────────────────────────

  function showSkeleton(count) {
    gridEl.innerHTML = "";
    updateGridLayout(count);
    for (let i = 0; i < count; i++) {
      const sk = document.createElement("div");
      sk.className = "tile skeleton";
      sk.setAttribute("aria-hidden", "true");
      gridEl.appendChild(sk);
    }
  }

  function clearSkeleton() {
    gridEl.innerHTML = "";
  }

  // ── Grid layout ───────────────────────────────────────────────────────────

  function updateGridLayout(count) {
    const cols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
    const rows = Math.ceil(count / cols);
    gridEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    gridEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    debug(`grid layout: ${cols}x${rows} for ${count} camera(s)`);
  }

  function streamUrl(cameraId) {
    return new URL(`api/ws?src=${encodeURIComponent(cameraId)}`, location.href);
  }

  function connectStream(stream, cameraId, muted = true) {
    stream.mode = "mse,webrtc";
    stream.media = "video,audio";
    stream._muted = muted;
    stream.src = streamUrl(cameraId);
    applyStreamMuted(stream);
    debug("connectStream:", cameraId, String(stream.src), muted ? "muted" : "unmuted");
  }

  function applyStreamMuted(stream) {
    if (stream.video) {
      stream.video.muted = stream._muted !== false;
    }
  }

  function setTileAudio(tile, stream, enabled) {
    tile.dataset.audio = enabled ? "on" : "off";
    stream._muted = !enabled;
    applyStreamMuted(stream);
    const btn = tile.querySelector(".tile-mute");
    if (btn) updateMuteButton(btn, enabled);
    debug("setTileAudio:", tile.dataset.id, enabled ? "on" : "off");
  }

  function updateMuteButton(btn, enabled) {
    btn.textContent = enabled ? "🔊" : "🔇";
    btn.setAttribute("aria-label", enabled ? "Mute camera" : "Unmute camera");
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
  }

  function createMuteButton(tile) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tile-mute";
    updateMuteButton(btn, tile.dataset.audio === "on");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const stream = tile.querySelector("video-stream");
      if (!stream) return;
      const enabled = tile.dataset.audio !== "on";
      setTileAudio(tile, stream, enabled);
    });
    return btn;
  }

  function disconnectStream(stream, cameraId) {
    debug("disconnectStream:", cameraId);
    stream.remove();
  }

  function attachStreamListeners(stream, camera, status) {
    stream.addEventListener("playing", () => {
      applyStreamMuted(stream);
      debug("stream playing:", camera.id);
      setStreamState(status, "live");
    });
    stream.addEventListener("waiting", () => {
      debug("stream buffering:", camera.id);
      setStreamState(status, "buffering");
    });
    stream.addEventListener("error", (e) => {
      debug("stream error:", camera.id, e);
      setStreamState(status, "error");
    });
    stream.addEventListener("stalled", () => {
      debug("stream stalled:", camera.id);
      setStreamState(status, "error");
    });
  }

  // ── Tile creation ─────────────────────────────────────────────────────────

  function createTile(camera) {
    debug("createTile:", camera.id, camera.name, camera.url || "(no url in config)");
    const tile = document.createElement("article");
    tile.className = "tile";
    tile.dataset.id = camera.id;
    tile.dataset.audio = "off";
    tile.setAttribute("tabindex", "0");
    tile.setAttribute("role", "button");
    tile.setAttribute("aria-label", `View ${camera.name} full screen`);

    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = camera.name;

    const status = document.createElement("span");
    status.className = "tile-status";
    status.setAttribute("aria-live", "polite");
    status.dataset.state = "connecting";

    const stream = document.createElement("video-stream");
    attachStreamListeners(stream, camera, status);
    const muteBtn = createMuteButton(tile);

    tile.appendChild(label);
    tile.appendChild(status);
    tile.appendChild(muteBtn);
    tile.appendChild(stream);
    // NOTE: connectStream() must be called AFTER the tile is in the DOM.
    // Do not call it here — caller is responsible (see init()).

    tile.addEventListener("click", () => showSingleView(camera.id, camera.name));
    tile.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        showSingleView(camera.id, camera.name);
      }
    });

    return tile;
  }

  function setStreamState(statusEl, state) {
    statusEl.dataset.state = state;
    const labels = { live: "Live", buffering: "Buffering…", error: "No signal", connecting: "Connecting…" };
    statusEl.setAttribute("aria-label", `Stream: ${labels[state] || state}`);
  }

  // ── View transitions ──────────────────────────────────────────────────────

  function showGridView() {
    const prevId = activeId;
    debug("showGridView", prevId ? `(from ${prevId})` : "");
    activeId = null;
    document.body.classList.remove("view-single");
    document.body.classList.add("view-grid");

    gridEl.querySelectorAll(".tile").forEach((tile) => {
      tile.classList.remove("active");
      const stream = tile.querySelector("video-stream");
      if (!stream) {
        const status = tile.querySelector(".tile-status");
        const newStream = document.createElement("video-stream");
        const camera = cameras.find((c) => c.id === tile.dataset.id);
        if (camera && status) attachStreamListeners(newStream, camera, status);
        if (!tile.querySelector(".tile-mute")) {
          tile.appendChild(createMuteButton(tile));
        }
        tile.appendChild(newStream);
        const audioOn = tile.dataset.audio === "on";
        connectStream(newStream, tile.dataset.id, !audioOn);
      } else if (!stream.isConnected) {
        debug("restore stream:", tile.dataset.id);
        tile.appendChild(stream);
        const audioOn = tile.dataset.audio === "on";
        connectStream(stream, tile.dataset.id, !audioOn);
      } else {
        applyStreamMuted(stream);
      }
    });

    // Restore focus to the tile that was active
    const prevTile = gridEl.querySelector(`[data-id="${prevId}"]`);
    if (prevTile) prevTile.focus();
  }

  function showSingleView(id, name) {
    debug("showSingleView:", id, name);
    activeId = id;
    document.body.classList.remove("view-grid");
    document.body.classList.add("view-single");
    singleTitle.textContent = name;

    gridEl.querySelectorAll(".tile").forEach((tile) => {
      const isActive = tile.dataset.id === id;
      tile.classList.toggle("active", isActive);

      const stream = tile.querySelector("video-stream");
      if (!stream) return;

      if (!isActive) {
        disconnectStream(stream, tile.dataset.id);
      } else if (!stream.isConnected) {
        debug("start stream:", id);
        tile.appendChild(stream);
        const audioOn = tile.dataset.audio === "on";
        connectStream(stream, id, !audioOn);
      } else {
        applyStreamMuted(stream);
      }
    });

    backBtn.focus();
  }

  // ── Keyboard navigation ───────────────────────────────────────────────────

  function bindControls() {
    backBtn.addEventListener("click", showGridView);

    document.addEventListener("keydown", (e) => {
      // Escape: exit single view
      if (e.key === "Escape" && document.body.classList.contains("view-single")) {
        showGridView();
        return;
      }

      // Arrow keys: navigate tiles in grid view
      if (document.body.classList.contains("view-grid")) {
        const tiles = Array.from(gridEl.querySelectorAll(".tile"));
        const idx = tiles.indexOf(document.activeElement);
        if (idx === -1) return;

        const cols = parseInt(getComputedStyle(gridEl).gridTemplateColumns.split(" ").length) || 2;
        const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
        const delta = moves[e.key];
        if (delta === undefined) return;

        e.preventDefault();
        const next = tiles[idx + delta];
        if (next) next.focus();
      }
    });
  }

  // ── Data fetch with retry ─────────────────────────────────────────────────

  async function fetchWithRetry(url, retries = MAX_RETRIES) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        debug(`fetch ${url} (attempt ${attempt}/${retries})`);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        debug(`fetch ok:`, data);
        return data;
      } catch (err) {
        debug(`fetch failed (attempt ${attempt}):`, err.message);
        if (attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
      }
    }
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  async function init() {
    debug("init start");
    bindControls();
    clearError();
    showSkeleton(4);

    try {
      await customElements.whenDefined("video-stream");
      debug("video-stream custom element ready");

      const setup = await fetchWithRetry(FETCH_URL);
      cameras = setup.cameras || [];
      debug("app.url:", setup.app?.url);

      clearSkeleton();

      if (cameras.length === 0) {
        showError("No cameras found in configuration.");
        return;
      }

      updateGridLayout(cameras.length);
      cameras.forEach((camera) => {
        const tile = createTile(camera);
        gridEl.appendChild(tile);  // DOM first — go2rtc requires src set after mount
        const stream = tile.querySelector("video-stream");
        connectStream(stream, camera.id, true);
      });
      debug("init complete,", cameras.length, "tile(s)");

      const first = gridEl.querySelector(".tile");
      if (first) first.focus();
    } catch (err) {
      debug("init failed:", err);
      clearSkeleton();
      showError(`Could not load camera list — ${err.message}.`, init);
    }
  }

  init();
})();
