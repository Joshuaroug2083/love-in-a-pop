"use strict";

const card = document.querySelector(".surprise");
const button = document.querySelector(".unseal");
const letter = document.querySelector(".letter");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const canvas = document.querySelector("#confetti");
const ctx = canvas.getContext("2d");
const random = (min, max) => min + Math.random() * (max - min);

function scatterHearts() {
  const garden = document.querySelector(".garden");
  const colors = ["white", "#ffb22c", "#ff79a2"];
  const hearts = [
    ["pink", 12, 17, 9, -24], ["red", 23, 33, 4.7, 16],
    ["pink", 7, 68, 4.8, 18], ["red", 19, 81, 8, -17],
    ["red", 81, 15, 7, 19], ["pink", 92, 34, 9, 28],
    ["red", 78, 65, 4.8, -20], ["pink", 89, 85, 7.5, 14]
  ];
  const stars = [
    [8, 24, 3, 0], [20, 11, 2, 1], [29, 23, 2.6, 0], [8, 37, 3, 0],
    [18, 47, 2.4, 1], [24, 63, 3.5, 0], [12, 78, 2, 1], [28, 88, 2.5, 0],
    [12, 90, 1.5, 2], [73, 10, 3, 0], [86, 21, 2, 1], [92, 15, 2.2, 0],
    [74, 31, 3.4, 0], [84, 43, 2.4, 2], [93, 48, 3.5, 0],
    [83, 73, 3.4, 1], [93, 78, 2, 0], [74, 82, 2.3, 0], [81, 91, 1.9, 2]
  ];
  function place(symbol, x, y, size, angle, color) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("class", symbol === "spark" ? "twinkle" : "treat");
    use.setAttribute("href", "#" + symbol);
    use.setAttribute("width", "100");
    use.setAttribute("height", "100");
    const props = {
      x: x + "%", y: y + "%", size: "clamp(" + size * 5 + "px," + size + "vmin," + size * 11 + "px)",
      angle: angle + "deg", color, delay: random(-4, 0) + "s",
      period: (symbol === "spark" ? random(1, 2.3) : random(3.1, 5)) + "s"
    };
    for (const [prop, value] of Object.entries(props)) svg.style.setProperty("--" + prop, value);
    svg.append(use);
    garden.append(svg);
  }
  hearts.forEach((args, i) => {
    place(...args, "white");
    garden.lastElementChild.dataset.heart = i + 1;
  });
  stars.forEach(([x, y, size, hue]) => place("spark", x, y, size, 0, colors[hue]));
}
scatterHearts();

const colors = ["#ee1a55", "#ff6188", "#ff3d76", "#fd8eb9", "#ffb021", "#fffdf7", "#ce7bff"];
const heart = new Path2D("M0 9C-19 -3 -6 -14 0 -6C6 -14 19 -3 0 9Z");
const star = new Path2D("M0 -11Q1 -1 9 0Q1 1 0 11Q-1 1 -9 0Q-1 -1 0 -11");
const curl = new Path2D("M-3 -16C12 -11 -12 -5 0 0S-8 11 4 16");
let pieces = [];
let timers = [];
let frame = 0;
let previous = 0;
let width, height, ratio;
let pulse;

function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

// Launch from the seal, from the sides, or in a ring like a firework.
function burst(x, y, count, direction = 0, firework = false) {
  const unit = Math.min(width, height, 900);
  const size = Math.max(0.63, unit / 800);
  for (let n = 0; n < count; n++) {
    const angle = Math.PI * 2 * n / count + random(-0.06, 0.06);
    const speed = unit * (firework ? random(0.4, 0.9) : random(0.55, 1.55));
    const kind = n % 10;
    const side = direction !== 0;
    pieces.push({
      x: width * x, y: height * y,
      vx: side ? direction * Math.min(width, 1300) * random(0.15, 0.82) : speed * Math.cos(angle),
      vy: side ? -height * random(1.04, 1.85) : speed * Math.sin(angle) - (firework ? 0 : height * 0.42),
      gravity: height * (side ? 1.4 : firework ? 0.53 : 0.93),
      drag: side ? 0.83 : firework ? 2.1 : 1.27,
      age: 0, life: firework ? random(0.8, 1.32) : random(1.7, 3.3),
      radius: random(0.6, 1.41) * size * (firework ? 0.78 : 1),
      spin: random(-6, 6), phase: random(0, Math.PI * 2),
      color: colors[Math.floor(Math.random() * (kind < 3 ? 4 : colors.length))],
      kind
    });
  }
  if (pieces.length > 420) pieces.splice(0, pieces.length - 420);
  if (!frame) {
    previous = performance.now();
    frame = requestAnimationFrame(draw);
  }
}

function draw(now) {
  const dt = Math.min((now - previous) / 1000, 0.05);
  previous = now;
  ctx.clearRect(0, 0, width, height);
  const message = document.querySelector(".greeting").getBoundingClientRect();
  const cardWidth = card.offsetWidth;
  const messageRadius = cardWidth * 0.42;
  const messageTop = message.top - cardWidth * 0.24;
  for (const p of pieces) {
    p.age += dt;
    const drag = Math.exp(-p.drag * dt);
    p.vx *= drag;
    p.vy = p.vy * drag + p.gravity * dt;
    const turn = p.phase + p.age * p.spin;
    p.x += (p.vx + Math.sin(turn * 2) * 45) * dt;
    p.y += p.vy * dt;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.kind < 3 ? Math.sin(turn) * 0.85 : turn);
    ctx.scale(p.radius, p.radius);
    const overMessage = Math.abs(width / 2 - p.x) < messageRadius
      && p.y > messageTop && p.y < message.bottom + 12;
    ctx.globalAlpha = Math.max(0, Math.min(1, (p.life - p.age) * 2.5)) * (overMessage ? 0.19 : 1);
    ctx.fillStyle = p.color;
    if (p.kind < 3) {
      ctx.fill(heart);
    } else if (p.kind < 5) {
      ctx.fill(star);
    } else if (p.kind === 5) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = p.color;
      ctx.stroke(curl);
    } else {
      ctx.scale(Math.cos(turn * 2), 1);
      ctx.fillRect(-4, -7, 8, 14);
    }
    ctx.restore();
  }
  pieces = pieces.filter(p => p.age < p.life && p.y < height + 30);
  frame = pieces.length ? requestAnimationFrame(draw) : 0;
}

function stopConfetti() {
  timers.forEach(clearTimeout);
  timers = [];
  pieces = [];
  cancelAnimationFrame(frame);
  frame = 0;
  pulse?.cancel();
  ctx.clearRect(0, 0, width, height);
}

function celebrate() {
  const first = !card.classList.contains("open");
  if (first) {
    card.classList.add("open");
    if (card.getBoundingClientRect().top < 0) card.scrollIntoView({block: "start"});
    button.querySelector(".label").textContent = "Again!";
    button.setAttribute("aria-label", "Again! Replay the celebration");
    document.querySelector("#title").textContent = "I love you!";
    document.querySelector("#announcement").textContent = "I love you! " + letter.querySelector(".greeting").textContent +
      (letter.querySelector(".signature").hidden ? "" : " " + letter.querySelector(".signature").textContent);
  }
  if (reduceMotion.matches) return;

  if (!first && letter.animate) {
    pulse?.cancel();
    pulse = letter.animate([
      {scale: 1}, {scale: 0.93, offset: 0.2}, {scale: 1.07, offset: 0.52}, {scale: 1}
    ], {duration: 540, easing: "ease-in-out"});
  }

  timers.forEach(clearTimeout);
  const seal = document.querySelector(".scene").getBoundingClientRect();
  burst(0.5, Math.min(0.85, (seal.top + seal.height * (first ? 0.73 : 0.4)) / height), 68);
  const delay = first ? 500 : 120;
  const cannons = () => {
    burst(0, 0.86, 78, 1);
    burst(1, 0.86, 78, -1);
  };
  timers = [
    setTimeout(cannons, delay),
    setTimeout(() => burst(0.19, 0.29, 44, 0, true), delay + 580),
    setTimeout(() => burst(0.83, 0.21, 46, 0, true), delay + 880),
    setTimeout(cannons, delay + 1450),
    setTimeout(() => burst(0.29, 0.17, 48, 0, true), delay + 2110),
    setTimeout(() => burst(0.76, 0.34, 48, 0, true), delay + 2460)
  ];
}

resize();
window.addEventListener("resize", resize);
window.addEventListener("pagehide", stopConfetti);
reduceMotion.addEventListener("change", stopConfetti);
