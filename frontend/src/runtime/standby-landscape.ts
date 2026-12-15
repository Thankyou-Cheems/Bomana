const width = 1280, height = 480;

function noise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z);
  const hash = (a: number, b: number) => {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  const u = ease(x - i), v = ease(z - j);
  return (1 - v) * ((1 - u) * hash(i, j) + u * hash(i + 1, j))
    + v * ((1 - u) * hash(i, j + 1) + u * hash(i + 1, j + 1));
}

function relief(x: number, z: number) {
  const ridge = (a: number, b: number) => 1 - Math.hypot(noise(a, b) * 2 - 1, .09);
  const scale = .59 * ridge(x, z) + .28 * ridge(x * 1.8, z * 1.8)
    + .1 * ridge(x * 3.7, z * 3.7) + .03 * ridge(x * 7, z * 7);
  const valley = Math.abs(x + .4 * Math.sin(z * 2));
  const slope = 1 - Math.exp(-valley * valley * .78);
  return (.08 + slope) * (.26 + scale ** 2) * (.62 + .38 * Math.cos(z * 1.9 + x));
}

// Decorative landscape in perspective. The active map owns a separate canvas.
function paint(canvas: HTMLCanvasElement) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const cols = 240, rows = 72;
  let previous: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows, depth = 1 / (.34 + t * .66);
    const y = 182 + 375 * t, row: number[] = [];
    const path = new Path2D();
    for (let i = 0; i <= cols; i++) {
      const x = (i / cols - .5) * 4.8 * (1 + .42 * (depth - 1));
      const h = relief(x, depth * 1.6) * (240 + 98 * t);
      const py = y - h;
      row.push(py);
      path.lineTo(i * width / cols, py);
    }
    const face = new Path2D(path);
    face.lineTo(width, height); face.lineTo(0, height); face.closePath();
    ctx.fillStyle = `rgb(${13 - 9*t} ${69 - 46*t} ${91 - 55*t})`;
    ctx.fill(face);
    ctx.lineWidth = j % 5 === 0 ? 1.5 : 1;
    ctx.strokeStyle = `rgba(104,216,237,${(.11 + .23*t) * (j % 5 === 0 ? 1.8 : 1)})`;
    ctx.stroke(path);
    if (previous.length) {
      ctx.beginPath();
      for (let i = 2; i < cols; i += 5) {
        const x = i * width / cols;
        ctx.moveTo(x, previous[i]!); ctx.lineTo(x, row[i]!);
      }
      ctx.strokeStyle = "rgba(98,195,214,.105)";
      ctx.lineWidth = .8;
      ctx.stroke();
    }
    previous = row;
  }
}

export function mountStandbyLandscape(empty: HTMLElement, signal: AbortSignal): void {
  const label = document.createElement("span");
  label.className = "standby-label";
  label.textContent = empty.textContent;
  const rose = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  rose.setAttribute("class", "standby-compass");
  rose.setAttribute("viewBox", "0 0 180 180");
  rose.setAttribute("aria-hidden", "true");
  rose.innerHTML = `
    <g fill="none" stroke="#82c6da">
      <circle cx="90" cy="90" r="81" opacity=".2"/>
      <circle cx="90" cy="90" r="68" opacity=".6" stroke-width="6" stroke-dasharray="1 4.934"/>
      <circle cx="90" cy="90" r="53" opacity=".32"/>
      <path d="M90 3v18m0 138v18M3 90h18m138 0h18" opacity=".65"/>
      <path d="M25 42a81 81 0 0 1 103-24" stroke="#ffce4a" stroke-width="2.5"/>
    </g>
    <g transform="rotate(24 90 90)">
      <path d="M90 45l30 83-30-18-30 18z" fill="#ffca37"/>
      <path d="M90 45v65l30 18z" fill="#e99315"/>
      <path d="M90 45l-5 51-25 32z" fill="#fff1ab"/>
      <path d="M60 128l30-18 30 18-30-28z" fill="#a96015"/>
    </g>`;
  const canvas = document.createElement("canvas");
  canvas.className = "standby-relief";
  canvas.setAttribute("aria-hidden", "true");
  empty.replaceChildren(canvas, rose, label);
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting || signal.aborted) return;
    observer.disconnect();
    paint(canvas);
  });
  observer.observe(empty);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}
