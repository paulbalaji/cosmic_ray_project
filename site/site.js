import { copyLink } from "./share.js";
const $ = (id) => document.getElementById(id);
const colors = ["#b9ffdc", "#ffbd94", "#c8b1ff"];
const names = ["North", "East", "West"];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const pad = (n) => String(n).padStart(2, "0");
const elapsed = (t) => pad(Math.floor(t / 60)) + ":" + pad(Math.floor(t % 60));
const pitch = (row) =>
  Math.round(69 + 12 * Math.log2(Math.round((row[1] + row[2] + row[3]) / 3) / 440));
const note = (midi) =>
  ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][midi % 12] +
  (Math.floor(midi / 12) - 1);

function context(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  return { ctx, width, height };
}

async function init() {
  const response = await fetch("events.json");
  if (!response.ok) throw Error("Missing recording");
  const { events, start } = await response.json();
  const epoch = Date.parse(start + "Z");
  const total = events.at(-1)[0];
  const seek = $("seek");
  const laneSize = 64;
  const channels = names.map((name, i) => {
    const button = document.createElement("button");
    button.style.setProperty("--color", colors[i]);
    button.innerHTML = "<b>" + name + "</b><span></span><i></i>";
    button.setAttribute("aria-label", name + " detector");
    button.setAttribute("aria-pressed", "true");
    $("mixer").append(button);
    button.onclick = () => {
      const enabled = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", enabled);
      if (outputs[i]) outputs[i].gain.setTargetAtTime(Number(enabled), audio.currentTime, 0.015);
      previous = -1;
      render();
    };
    return button;
  });

  const speeds = document.querySelectorAll("[data-rate]");
  let audio,
    master,
    running = false,
    position = 0,
    rate = Number(document.querySelector('[data-rate][aria-pressed="true"]').dataset.rate);
  let index = 0,
    next = 0,
    origin = 0,
    previous = -1,
    animation;
  const outputs = [],
    voices = new Set();

  function setupAudio() {
    audio = new AudioContext();
    master = audio.createGain();
    master.gain.value = Number($("gain").value) / 100;
    master.connect(audio.destination);
    channels.forEach((button, i) => {
      const gain = audio.createGain();
      gain.gain.value = Number(button.ariaPressed === "true");
      const pan = audio.createStereoPanner();
      pan.pan.value = [0, 0.7, -0.7][i];
      gain.connect(pan).connect(master);
      outputs.push(gain);
    });
  }

  function sound(row, at) {
    const frequency = 440 * 2 ** ((pitch(row) - 69) / 12);
    outputs.forEach((bus, i) => {
      if (!row[i + 1]) return;
      const tone = audio.createOscillator();
      tone.type = i === 2 ? "triangle" : "sine";
      tone.frequency.value = frequency;
      const level = audio.createGain();
      const amplitude = 0.006 * Math.round(Math.cbrt(row[i + 1]));
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(amplitude, at + 0.009);
      level.gain.exponentialRampToValueAtTime(0.00001, at + 1.3);
      tone.connect(level).connect(bus);
      tone.start(at);
      tone.stop(at + 1.31);
      voices.add(tone);
      tone.onended = () => voices.delete(tone);
    });
  }

  // Paint just once per ridge. A recording is a sequence of 64-event strips.
  let landscape, front, field;
  function drawField() {
    field = context($("field"));
    const { width: w, height: h } = field;
    landscape = document.createElement("canvas");
    landscape.width = field.ctx.canvas.width;
    landscape.height = field.ctx.canvas.height;
    const c = landscape.getContext("2d");
    c.scale(landscape.width / w, landscape.height / h);
    for (let i = 0; i < 250; i++) {
      c.fillStyle = "rgba(203,190,255," + (0.12 + (0.35 * (i % 7)) / 7) + ")";
      c.fillRect(((i * 0.61803) % 1) * w, ((i * i * 0.3342) % 1) * h, 1.2, 1.2);
    }
    const rows = 30;
    front = Math.min(Math.floor(index / laneSize), Math.ceil(events.length / laneSize) - rows);
    const base = h - 64,
      rise = h * 0.32;
    const strips = [];
    for (let r = rows - 1; r >= 0; r--) {
      const depth = r / (rows - 1);
      const line = new Path2D();
      const points = (strips[r] = []);
      const scale = (1 - depth * 0.44) * (w < 640 ? 0.9 : 0.93);
      const y = base - depth * (base - h * 0.35);
      for (let col = 0; col < laneSize; col++) {
        const record = events[(front + r) * laneSize + col];
        const mean = record ? (record[1] + record[2] + record[3]) / 3 : 0;
        const x = w * (0.5 + (col / (laneSize - 1) - 0.5) * scale);
        const height = rise * (1 - depth * 0.28) * Math.pow(mean / 2047, 0.72);
        points.push([x, y - height]);
        if (col === 0) line.moveTo(x, y - height);
        else {
          const [px, py] = points[col - 1];
          const mid = (px + x) / 2;
          line.bezierCurveTo(mid, py, mid, y - height, x, y - height);
        }
      }
      const fill = new Path2D(line);
      fill.lineTo(points.at(-1)[0], h);
      fill.lineTo(points[0][0], h);
      fill.closePath();
      c.fillStyle = "rgba(17,15,32,.92)";
      c.fill(fill);
      const hue = 161 + depth * 142;
      c.strokeStyle = "hsla(" + hue + ",88%,76%," + (1 - 0.64 * depth) + ")";
      c.lineWidth = 1.55 - depth * 0.7;
      c.stroke(line);
    }
    field.strips = strips;
  }

  function drawBars() {
    const { ctx: c, width: w, height: h } = context($("bars"));
    const values = new Array(Math.ceil(w / 4)).fill(0);
    for (const [time, n, e, west] of events) {
      const bin = Math.floor(((values.length - 1) * time) / total);
      values[bin] = Math.max(values[bin], n, e, west);
    }
    values.forEach((value, i) => {
      const size = 2 + (h - 4) * Math.sqrt(value / 2047);
      c.fillStyle = "#968ea9";
      c.fillRect(i * 4, h / 2 - size / 2, 2, size);
    });
  }

  let displayedSecond = -1;
  function render() {
    const second = Math.floor(position);
    if (displayedSecond === second && previous === index) return;
    displayedSecond = second;
    const current = events[index];
    const date = new Date(epoch + position * 1000).toISOString();
    $("clock").textContent = date.slice(11, 19);
    $("date").textContent =
      date.slice(8, 10) + (date.slice(5, 7) === "02" ? " Feb " : " Mar ") + date.slice(0, 4);
    $("time").textContent = elapsed(position / rate) + " / " + elapsed(total / rate);
    seek.value = second;
    $("spectrum").style.setProperty("--played", (100 * position) / total + "%");
    seek.setAttribute("aria-valuetext", $("date").textContent + " " + $("clock").textContent);
    if (previous === index) return;
    if (Math.floor(previous / laneSize) !== Math.floor(index / laneSize)) drawField();
    previous = index;
    const midi = pitch(current);
    $("number").textContent = index + 1;
    $("note").textContent = note(midi) + " · " + Math.round(440 * 2 ** ((midi - 69) / 12)) + " Hz";
    channels.forEach((button, i) => {
      const value = current[i + 1];
      button.querySelector("span").textContent = button.ariaPressed === "true" ? value : "Muted";
      button.style.setProperty("--level", 100 * Math.cbrt(value / 2047) + "%");
    });
    const { ctx: c, width: w, height: h, strips } = field;
    c.clearRect(0, 0, w, h);
    c.drawImage(landscape, 0, 0, w, h);
    const [x, y] = strips[Math.floor(index / laneSize) - front][index % laneSize];
    c.save();
    const sum = current[1] + current[2] + current[3];
    let angle = -Math.PI / 2;
    for (const [i, color] of colors.entries()) {
      const span = (Math.PI * 2 * current[i + 1]) / sum;
      if (span > 0) {
        c.beginPath();
        c.arc(x, y, 10, angle, angle + span);
        c.strokeStyle = color;
        c.lineWidth = 3;
        c.stroke();
      }
      angle += span;
    }
    c.fillStyle = "#fff";
    c.shadowColor = colors[0];
    c.shadowBlur = reduced.matches ? 0 : 12;
    c.beginPath();
    c.arc(x, y, 4, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function tick() {
    position = Math.min(total, Math.max(0, (audio.currentTime - origin) * rate));
    while (next < events.length && events[next][0] <= position + rate * 0.09) {
      const row = events[next++];
      if (row[0] >= position - rate * 0.15)
        sound(row, Math.max(audio.currentTime, origin + row[0] / rate));
    }
    while (index + 1 < events.length && events[index + 1][0] <= position) index++;
    render();
    if (position >= total) setRunning(false);
    else animation = requestAnimationFrame(tick);
  }

  function setRunning(value) {
    running = value;
    $("playIcon").textContent = running ? "Ⅱ" : "▶";
    $("playText").textContent = running ? "Pause" : "Play";
    cancelAnimationFrame(animation);
    if (running) {
      origin = audio.currentTime - position / rate;
      tick();
    }
  }

  function jump(value) {
    displayedSecond = -1;
    for (const tone of voices) tone.stop();
    voices.clear();
    position = value;
    next = events.findIndex((row) => row[0] >= value);
    index = events[next][0] === value ? next : next - 1;
    if (running) setRunning(true);
    else render();
  }

  $("play").onclick = async () => {
    try {
      if (!audio) setupAudio();
      if (running) {
        setRunning(false);
        await audio.suspend();
      } else {
        if (position >= total) jump(0);
        await audio.resume();
        setRunning(true);
      }
    } catch {
      $("error").textContent = "Audio could not start. Check this browser’s audio permissions.";
    }
  };
  $("reset").onclick = () => jump(0);
  seek.oninput = () => jump(Number(seek.value));
  for (const button of speeds) {
    button.onclick = () => {
      rate = Number(button.dataset.rate);
      for (const option of speeds) option.setAttribute("aria-pressed", option === button);
      jump(position);
    };
  }
  $("gain").oninput = () => {
    if (master) master.gain.setTargetAtTime(Number($("gain").value) / 100, audio.currentTime, 0.02);
  };
  seek.addEventListener("keydown", (event) => {
    if (event.key === "PageDown" || event.key === "PageUp") {
      event.preventDefault();
      jump(Math.max(0, Math.min(total, position + (event.key === "PageUp" ? 1 : -1) * rate * 5)));
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.code === "Space" && !event.repeat && event.target === document.body) {
      event.preventDefault();
      $("play").click();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && running) $("play").click();
  });
  window.addEventListener("resize", () => {
    previous = -1;
    drawBars();
    render();
  });
  function loadRecording() {
    if (running) {
      setRunning(false);
      audio.suspend();
    }
    const state = new URLSearchParams(location.hash.length <= 128 ? location.hash.slice(1) : "");
    const read = (key, limit, fallback) => {
      const value = state.get(key);
      return /^\d{1,6}$/.test(value) && Number(value) <= limit ? Number(value) : fallback;
    };
    const speed = read("speed", 640, 320);
    rate = Array.from(speeds).some((b) => Number(b.dataset.rate) === speed) ? speed : 320;
    speeds.forEach((b) => b.setAttribute("aria-pressed", Number(b.dataset.rate) === rate));
    $("gain").value = read("gain", 100, 60);
    $("gain").oninput();
    const mask = /^[01]{3}$/.test(state.get("channels")) ? state.get("channels") : "111";
    channels.forEach((button, i) => {
      button.setAttribute("aria-pressed", mask[i] === "1");
      if (outputs[i]) outputs[i].gain.value = Number(mask[i]);
    });
    previous = -1;
    jump(read("t", total, 0));
  }
  $("share").onclick = () => {
    if (running) $("play").click();
    const mask = channels.map((b) => Number(b.ariaPressed === "true")).join("");
    copyLink(
      new URLSearchParams({
        t: Math.floor(position),
        speed: rate,
        gain: $("gain").value,
        channels: mask,
      }),
    );
  };
  window.addEventListener("hashchange", loadRecording);
  drawBars();
  loadRecording();
  seek.disabled = $("play").disabled = false;
}

init().catch((error) => {
  console.error(error);
  $("error").textContent = "The recording could not load. Refresh to try again.";
});
