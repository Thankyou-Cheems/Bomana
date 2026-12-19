const RadarClass = (() => {
  const root = $("radarClass");
  const colors = ["#6fe8d2", "#ffab78"];
  const green = "#78e4ca",
    amber = "#ffc468",
    dim = "#91aaba";
  const exercises = [
    [34, 28, 0, 0],
    [6, 22, -1500, 90],
    [4, 18, 0, 180],
    [-6, 18, 5100, 0],
    [0, 53, 300, 0],
  ];
  const terms = {
    SRC: "常规脉冲搜索。看目标的方位与距离，下视时留意地面回波。",
    PD: "脉冲多普勒搜索。用速度区分回波，目标横穿时可能落入地杂波凹口。",
    HDN: "偏迎头的速度筛选。看这部雷达的具体速度窗，尾追表现随机型变化。",
    VS: "速度搜索。游戏中以速度为主要读数，此处用统一的几何距离图对照。",
    TWS: "边扫边跟。搜索时更新多条航迹，指定目标仍能继续扫描。",
    STT: "单目标跟踪。天线集中跟随一个目标，不能把搜索接触当成已锁定。",
    ACM: "近距自动截获。把目标放进机头瞄准区，等待雷达转入跟踪。",
    HMD: "头盔瞄准。用视线指定搜索方向，仍受天线转角限制。",
    MTI: "动目标显示。结合运动特征抑制固定背景，低空工作条件随机型而变。",
    ATM: "对空目标搜索。地面杂波和载机运动都会影响低空回波。",
    IRST: "红外搜索跟踪。靠热辐射观察目标，此处的雷达模型不推算红外探测距离。",
    GTM: "搜索地面动目标。SEA 用于对海搜索，课堂只计算空中目标。",
  };
  const aircraft = catalog
    .map((d, t) => ({ d, t }))
    .filter(({ d }) => !d.ground && d.scans.some((s) => s.air !== false));
  const lookup = (code) => aircraft.find(({ d }) => d.code === code)?.t;
  const defaults = [lookup("f_16a_block_15_adf"), lookup("fa_18e_block_2")];
  const demos = [
    ["示范 · 扇区宽窄", [0, "PD", 0], [0, "PD", 2]],
    ["示范 · PD 与 SRC", [0, "PD", 0], [0, "SRC", 0]],
    ["示范 · 尾追与 HDN", [1, "TWS", 0], [1, "TWS HDN", 0]],
    ["示范 · 6 行与 12 行", [1, "TWS", 0], [1, "TWS", 1]],
    ["示范 · 复扫快慢", [0, "PD", 0], [0, "PD", 1]],
  ];
  const ids = ["Az", "Range", "Height", "Aspect"];
  const number = (n, digits = 1) => Number(n.toFixed(digits)).toString();
  const sign = (v, digits = 1) => (v > 0 ? "+" : "") + number(v, digits);
  const deg = (v) => sign(v) + "°";
  const meters = (v) => sign(v, 0) + " m";
  const speed = (v) => sign(v, 0) + " m/s";
  const clock = Theater.clock;
  const set = (el, text) => {
    if (el.textContent !== text) el.textContent = text;
  };
  const label = (name) =>
    ({ common: "SRC", search: "SRC", pulse: "SRC", mti: "MTI", radar: "SRC" })[
      name
    ] ?? name;
  const title = (t) =>
    Theater.short(t)
      .replace(/^F (\d+)/, "F-$1")
      .replace(" BLOCK ", " Block ");
  function interpretation(mode) {
    if (mode.includes("VS")) return terms.VS;
    if (mode.includes("HDN")) return terms.HDN;
    return terms[mode] ?? "对照扫描区域和目标种类，再看速度筛选。";
  }
  function observed(f, target, t) {
    const frame = AirBattle.recorded(f, t);
    if (!frame) return null;
    const { word, contacts, targets } = frame;
    const info = radarModes[catalog[f.t].sensor];
    const contact = contacts.includes(target.id),
      selected = targets.includes(target.id);
    const tx = word & 15,
      zone = (word >> 4) & 63,
      signal = (word >> 10) & 15;
    const pattern = info && Object.keys(info.zones)[zone];
    const key = info?.transivers[tx];
    const pulse = info?.signals[signal];
    const known = key && pattern && pulse;
    const candidates = known
      ? info.menu.filter((m) => {
          if (m.index == null || !m.patterns.includes(pattern)) return false;
          const tx = catalog[f.t].scans[m.index];
          return (
            tx.key === key &&
            (tx.signal === pulse ||
              tx.revisit?.signal === pulse ||
              (m.label.startsWith("TWS") && /twsTrack/i.test(pulse)))
          );
        })
      : [];
    const entry = candidates.length === 1 ? candidates[0] : null;
    let mode = "模式未匹配";
    if (word === -1) mode = "未开启";
    else if (candidates.length)
      mode = candidates.map((v) => label(v.label)).join(" / ");
    else if (known && /irst/i.test(key))
      mode = info.zones[pattern]?.track ? "IRST 跟踪" : "IRST";
    else if (known && info.zones[pattern]?.track)
      mode = /hmd/i.test(pattern) ? "HMD 跟踪" : "STT 跟踪";
    else if (known && /lock/i.test(pattern))
      mode = /bvr/i.test(pattern)
        ? "BVR 截获"
        : /hmd/i.test(pattern)
          ? "HMD 截获"
          : "ACM 截获";
    else if (known && /search/i.test(pattern) && /search/i.test(pulse))
      mode = key.toUpperCase() + " 搜索";
    const detail =
      word === -1
        ? "该帧未记录雷达工作"
        : (contact ? "接触表有 " : "接触表未列 ") +
          target.tag +
          (selected ? " · 已指定" : "") +
          (candidates.length > 1 ? " · 模式无法细分" : "");
    return { ...frame, label: mode, entry, pattern, contact, selected, detail };
  }

  function records(f, g, start, end) {
    const runs = [];
    if (!f.radar?.length) return runs;
    for (const [ms] of f.radar) {
      const t = ms / 1000;
      if (t < start - 0.8) continue;
      if (t > end) break;
      const prev = runs.at(-1);
      if (prev) prev.end = Math.min(prev.end, t);
      const target = AirBattle.segmentAt(g, t);
      if (!target || t > g.death) continue;
      const r = observed(f, g, t);
      if (!r) continue;
      const until = min(
        t + 0.8,
        AirBattle.segmentAt(f, t).end,
        target.end,
        g.death,
        end,
      );
      const kind = r.selected
        ? "selected"
        : r.contact
          ? "contact"
          : r.word === -1
            ? "off"
            : "mode";
      const key = [r.label, r.pattern, r.contact, r.selected].join("/");
      if (prev?.key === key && prev.end >= t - 1e-6) prev.end = until;
      else
        runs.push({
          key,
          t,
          end: until,
          kind,
          contact: r.contact,
          selected: r.selected,
          label: r.label,
          title: r.label + " · " + r.detail,
        });
    }
    return runs
      .filter((r) => r.end >= start)
      .map((r) => ({ ...r, t: max(start, r.t) }));
  }

  function seekLesson(t) {
    pause();
    lesson.t = clamp(t, lesson.start, lesson.end);
    render();
  }
  function buildLog() {
    const { a, b, start, end } = lesson;
    const board = $("radarLog"),
      lanes = $("logLanes");
    const runs = [records(a, b, start, end), records(b, a, start, end)];
    const times = [...new Set(runs.flat().map((r) => r.t))].sort(
      (x, y) => x - y,
    );
    lanes.replaceChildren();
    $("firstSeen").replaceChildren();
    board.hidden = !times.length || end <= start;
    if (board.hidden) return;
    const pct = (t) => (100 * (t - start)) / (end - start) + "%";
    const format = (t) => clock(t) + "." + (Math.floor(t * 10 + 1e-5) % 10);
    for (const [i, row] of runs.entries()) {
      const label = document.createElement("span");
      label.textContent = i ? b.tag : a.tag;
      const lane = document.createElement("div");
      lane.className = "log-lane";
      if (!row.length) lane.textContent = "这段航迹没有可读的雷达状态";
      for (const r of row) {
        const seg = document.createElement("button");
        seg.className = r.kind;
        seg.style.left = pct(r.t);
        seg.style.right = (100 * (end - r.end)) / (end - start) + "%";
        seg.title =
          label.textContent +
          "　" +
          format(r.t) +
          " – " +
          format(r.end) +
          "　" +
          r.title;
        seg.setAttribute("aria-label", seg.title);
        seg.tabIndex = -1;
        const caption = document.createElement("span");
        caption.textContent = r.label;
        seg.append(caption);
        seg.onclick = () => seekLesson(r.t);
        lane.append(seg);
      }
      lanes.append(label, lane);
    }
    for (const [key, title] of [
      ["contact", "接触表首见"],
      ["selected", "首次指定"],
    ]) {
      const first = runs.map((row) => row.find((r) => r[key]));
      if (!first.some(Boolean)) continue;
      const group = document.createElement("div");
      group.textContent = title;
      for (const [i, event] of first.entries()) {
        const jump = document.createElement("button");
        jump.disabled = !event;
        jump.textContent =
          (i ? b : a).tag +
          " " +
          (event ? (event.t === start ? "起点已有" : format(event.t)) : "未见");
        if (event) jump.onclick = () => seekLesson(event.t);
        group.append(jump);
      }
      if (first.every((e) => e && e.t > start)) {
        const gap = first[1].t - first[0].t;
        group.append(
          Math.abs(gap) < 0.001
            ? "同帧"
            : (gap > 0 ? a : b).tag + " 早 " + number(Math.abs(gap), 2) + " s",
        );
      }
      $("firstSeen").append(group);
    }
    $("logPrev").onclick = () =>
      seekLesson(times.findLast((t) => t < lesson.t - 0.001) ?? times.at(-1));
    $("logNext").onclick = () =>
      seekLesson(times.find((t) => t > lesson.t + 0.001) ?? times[0]);
    set($("logRange"), clock(start) + " – " + clock(end));
  }

  const cards = [];
  let visible = false,
    animating = false,
    raf = 0,
    prev = 0,
    elapsed = 0,
    exercise = 0,
    situation,
    lesson,
    back,
    choose;
  const live = () => exercise === -1 && !!lesson;
  function build(i) {
    const el = document.createElement("article");
    el.className = "scope-card";
    el.style.setProperty("--tone", colors[i]);
    const side = i ? "B" : "A";
    el.innerHTML =
      '<div class="scope-header">' +
      '<button class="plane-selector" aria-label="' +
      side +
      ' 方选择飞机"><canvas aria-hidden="true"></canvas><span><strong></strong><small></small></span><i>⌄</i></button>' +
      '<div class="scope-state"></div></div>' +
      '<div class="mode-rack"><div class="switches" aria-label="' +
      side +
      ' 方雷达模式"></div>' +
      '<select class="pattern" aria-label="' +
      side +
      ' 方搜索区域"></select></div>' +
      '<div class="scope-explain"></div>' +
      '<div class="trace" hidden><span></span><button>跟随实录</button></div>' +
      '<canvas class="scope" role="img" aria-label="' +
      side +
      ' 方方位、距离、俯仰和速度图"></canvas>' +
      '<div class="scope-values"></div>' +
      '<div class="scope-guide"><div></div><button class="boresight">移动天线</button></div>' +
      '<details class="mode-info"><summary>机载模式与截获方式</summary><div></div></details>';
    $("instruments").append(el);
    const get = (key) => el.querySelector("." + key);
    const card = {
      el,
      get,
      side,
      i,
      buttons: get("switches"),
      zones: get("pattern"),
      trace: get("trace"),
      state: get("scope-state"),
      visual: get("scope"),
      advice: get("scope-guide").firstChild,
      aim: get("boresight"),
    };
    bindScope(card);
    card.follow = card.trace.querySelector("button");
    card.follow.onclick = () => {
      card.following = !card.following;
      card.steer = false;
      render();
    };
    const panel = get("scope-values");
    card.readouts = ["方位范围", "扫描行数", "复扫周期", "速度窗 m/s"].map(
      (name) => {
        const line = document.createElement("div");
        const value = document.createElement("strong");
        line.append(name, value);
        panel.append(line);
        return value;
      },
    );
    get("plane-selector").onclick = () => {
      pause();
      choose(i);
    };
    card.zones.onchange = () => {
      card.following = false;
      setZone(card, card.zones.value);
    };
    card.aim.onclick = () => {
      card.following = false;
      card.steer = !card.steer;
      render();
    };
    cards.push(card);
  }
  function select(card, t, preferred, pattern) {
    const d = catalog[t],
      lib = radarModes[d.sensor];
    card.following = false;
    card.t = t;
    card.steer = false;
    card.lib = lib;
    card.row = null;
    const plane = card.get("plane-selector");
    set(plane.querySelector("strong"), title(t));
    set(
      plane.querySelector("small"),
      (d.radar || "未收录雷达") + "　/　" + card.side,
    );
    plane.title = title(t) + " · 选择飞机";
    card.model = hangarAircraft(d.code);
    const canvas = plane.querySelector("canvas");
    canvas.hidden = !card.model;
    if (visible && card.model)
      card.model.draw(canvas, card.i ? -0.82 : 0.82, 0.58);
    card.buttons.replaceChildren();
    card.menu = searchMenu(d);
    for (const entry of card.menu) {
      const btn = document.createElement("button");
      btn.textContent = label(entry.label);
      btn.title = interpretation(btn.textContent);
      btn.onclick = () => {
        card.following = false;
        setMode(card, entry);
      };
      card.buttons.append(btn);
    }
    if (!card.menu.length) {
      const span = document.createElement("span");
      span.textContent = "没有可用的对空搜索配置";
      card.buttons.append(span);
    }
    const selected =
      card.menu.find((m) => m.index === preferred) ?? card.menu[0];
    setMode(card, selected, pattern);
  }
  function setMode(card, entry, pattern) {
    card.row = entry;
    for (const [i, b] of [...card.buttons.children].entries())
      b.setAttribute("aria-pressed", String(card.menu[i] === entry));
    const opts = entry?.patterns ?? [];
    const zones = card.lib?.zones;
    card.zones.replaceChildren(
      ...opts.map((id, i) => {
        const z = zones[id];
        const name = "±" + number(z.width) + "° × " + z.bars + " 行";
        return new Option(name, id, false, pattern === id || (!pattern && !i));
      }),
    );
    card.zones.hidden = !opts.length;
    card.zones.disabled = opts.length <= 1;
    setZone(card, card.zones.value);
  }
  function setZone(card, id) {
    const { t, row, lib } = card;
    const tx = row && catalog[t].scans[row.index];
    const zone = lib?.zones[id];
    card.tx = tx ? { ...tx, ...zone, pattern: id } : null;
    card.steer = false;
    const doc = card.get("mode-info").lastChild;
    const text = [];
    if (lib?.direct)
      text.push(
        "切换模式　" + lib.menu.map((m) => label(m.label)).join(" → ") + " ↺",
      );
    else if (tx)
      text.push(
        "已解析配置　" +
          card.menu.map((m) => label(m.label)).join(" / ") +
          "。切换条件由机型决定。",
      );
    if (tx) {
      text.push(label(row.label) + "　" + interpretation(label(row.label)));
      const shapes = Object.entries(lib.zones);
      const cone = shapes.find(
        ([k, z]) => /boresight|acmLock/i.test(k) && z?.cone,
      );
      const track = shapes.find(
        ([k, z]) => z?.track && /^(radar)?track$/i.test(k),
      );
      if (cone)
        text.push(
          "近距瞄准锥　±" +
            number(cone[1].cone, 2) +
            "°，扫描周期 " +
            number(cone[1].period, 3) +
            " s。",
        );
      if (track?.[1].limits && tx.track)
        text.push(
          "跟踪方位限位　" +
            track[1].limits.join("° 至 ") +
            "°。搜索区只覆盖其中一部分。",
        );
      if (tx.memory)
        text.push(
          "TWS 航迹保留参数 " +
            number(tx.memory) +
            " s。目标离开扫描区时，标记可能暂时保留。",
        );
      text.push(
        "当前扇区 " +
          id +
          " · " +
          tx.signal +
          " · 参考目标 " +
          tx.ref +
          " m² 时配置距离 " +
          number(tx.km) +
          " km。",
      );
    } else
      text.push(
        "未收录这架飞机的对空搜索配置。点机型可换一部雷达，用原航迹对照。",
      );
    doc.replaceChildren(
      ...text.map((s) => {
        const p = document.createElement("p");
        p.textContent = s;
        return p;
      }),
    );
    card.get("mode-info").firstChild.textContent = lib?.direct
      ? "游戏模式顺序与截获方式"
      : "机载模式与截获方式";
    const values = card.tx
      ? [
          "±" + number(zone.width) + "°",
          zone.bars + " 行",
          number(zone.period, 2) + " s",
          tx.doppler
            ? tx.doppler.map((v) => number(v, 0)).join(" 至 ")
            : "未列出",
        ]
      : ["—", "—", "—", "—"];
    card.readouts.forEach((el, i) => set(el, values[i]));
    card.aim.disabled = !tx;
    render();
  }

  function geometry() {
    if (live()) {
      const { a, b, t } = lesson;
      const x = AirBattle.state(a, t),
        y = AirBattle.state(b, t);
      if (!x || !y) return [];
      const pair = (u, v, f, g) => ({
        a: u,
        b: v,
        f,
        g,
        rec: observed(f, g, t),
      });
      const forward = pair(x, y, a, b),
        reverse = pair(y, x, b, a);
      return $("lessonDirection").value === "a"
        ? [forward, forward]
        : $("lessonDirection").value === "b"
          ? [reverse, reverse]
          : [forward, reverse];
    }
    const [az, range, height, aspect] = situation;
    const a = unit(cards[0].t, 0, 0, 0, 4, 280);
    const b = unit(
      lookup("mig_29_9_12"),
      range * sin(az * D),
      range * cos(az * D),
      az + 180 - aspect,
      4 + height / 1000,
      260,
    );
    return [
      { a, b },
      { a, b },
    ];
  }
  function extent(tx) {
    const center = tx.centerEl || 0;
    const span = ((tx.bars - 1) * tx.step) / 2;
    return [
      clamp(center - span, ...tx.elevation) - tx.beam[1],
      clamp(center + span, ...tx.elevation) + tx.beam[1],
    ];
  }
  function aimTowards(value, limits, span) {
    return limits[1] - limits[0] < span * 2
      ? (limits[0] + limits[1]) / 2
      : clamp(value, limits[0] + span, limits[1] - span);
  }
  function reading(card, scene) {
    const { b, rec } = scene;
    if (
      card.following &&
      rec?.entry &&
      (rec.entry !== card.row || rec.pattern !== card.tx?.pattern)
    ) {
      pending = true;
      setMode(card, rec.entry, rec.pattern);
      pending = false;
    }
    const a = { ...scene.a, t: card.t, phase: 0, mode: card.row?.index ?? 0 };
    const seconds = live() ? lesson.t - lesson.start : elapsed;
    let tx = card.tx;
    if (tx && card.following && rec?.entry && rec.az != null)
      tx = { ...tx, centerAz: rec.az, centerEl: rec.el };
    const calculate = () =>
      sample(a, b, "client", seconds, AirBattle.terrain, tx);
    let m = calculate();
    if (tx && card.steer) {
      tx = {
        ...tx,
        centerAz: aimTowards(m.bearing, tx.limits, tx.width),
        centerEl: aimTowards(
          m.elevation,
          tx.elevation,
          ((tx.bars - 1) * tx.step) / 2,
        ),
      };
      m = calculate();
    }
    const reasons = {
      未配置: ["无对空配置", "请选择另一架带对空雷达的飞机。"],
      模式外: ["模式不匹配", "当前搜索模式不接收这类目标。"],
      方位外: [
        "方位外",
        "目标在 " + deg(m.bearing) + "。调宽扫描区，或移动天线中心。",
      ],
      俯仰外: [
        "俯仰外",
        "目标仰角 " + deg(m.elevation) + "。增加扫描行数，或移动天线中心。",
      ],
      近界内: ["距离过近", "目标比模式近界更近。检查近距截获方式和搜索距离。"],
      超距: [
        "超出参考距离",
        "当前角度的机体反射估算不足，或超出配置量程。放大标尺不会增加搜索距离。",
      ],
      速度外: [
        "速度窗外",
        "筛选速度 " + speed(m.window?.speed || 0) + "。试试其他搜索模式。",
      ],
      垂直重叠: ["方位不定", "两机水平位置重合，请移动到前后时刻。"],
    };
    let next = null,
      answer = reasons[m.state];
    if (catalog[b.t].unknown)
      answer = [
        "目标机型未知",
        "只能读出位置。缺少反射参数，无法估计搜索距离。",
      ];
    if (!answer && tx) {
      const stride = tx.period / tx.bars;
      const f = clamp(
        ((m.bearing - (tx.centerAz || 0)) / tx.width + 1) / 2,
        0,
        1,
      );
      for (let i = 0; i < tx.bars; i++) {
        const el = clamp(
          (i - (tx.bars - 1) / 2) * tx.step + (tx.centerEl || 0),
          ...tx.elevation,
        );
        if (Math.abs(el - m.elevation) > tx.beam[1]) continue;
        const dt =
          ((i + sweepFraction(i, f)) * stride -
            (seconds % tx.period) +
            tx.period) %
          tx.period;
        if (next == null || next > dt) next = dt;
      }
      if (next == null)
        answer = ["行间空隙", "仰角落在扫描行之间，移动天线中心试试。"];
      else if (m.window.main || m.window.zero)
        answer = [
          m.window.main ? "地杂波凹口" : "零速凹口",
          "速度落在配置的抑制带内。回波可能减弱，无法据此断定脱锁。",
        ];
      else if (m.state === "扫中")
        answer = ["波束扫过", "此刻波束覆盖目标。是否检出还取决于回波和杂波。"];
      else
        answer = [
          "扫描区内",
          "保持当前几何，波束扫到该方位约需 " + number(next, 2) + " s。",
        ];
    }
    return { a, b, tx, m, answer, next, scene };
  }
  function updateCard(card, read, scale, axes) {
    const { tx, m, answer, scene } = read;
    const { rec, f, g } = scene;
    set(card.state, (f ? "推演 · " : "") + answer[0]);
    card.state.dataset.kind =
      read.next == null
        ? "out"
        : m.window.main || m.window.zero
          ? "warn"
          : "in";
    const offscreen = m.dist > scale;
    set(
      card.advice,
      offscreen
        ? "标尺外 · 目标 " + number(m.dist) + " km，把标尺调大再看。"
        : answer[1],
    );
    set(card.aim, card.steer ? "天线回中" : "移动天线");
    card.aim.classList.toggle("on", card.steer);
    card.aim.title = "把扫描中心移向当前目标，受天线限位约束";
    card.trace.hidden = !f;
    if (f) {
      const label = f.tag + " 看 " + g.tag + "　·　";
      const info = rec
        ? rec.label +
          "　" +
          rec.detail +
          (rec.az != null ? "　中心 " + deg(rec.az) + " / " + deg(rec.el) : "")
        : "该帧无可读雷达状态";
      set(card.trace.firstChild, "实录  " + label + info);
      card.follow.hidden = !(
        card.t === f.t &&
        f.radar?.length &&
        card.menu.length
      );
      card.follow.setAttribute("aria-pressed", String(!!card.following));
      set(
        card.follow,
        card.following ? (rec?.entry ? "回中复算" : "停止跟随") : "跟随实录",
      );
    }
    const note = card.get("scope-explain");
    set(
      note,
      tx
        ? card.following && !rec?.entry
          ? "该帧无法对应搜索模式，按上方选项推演。"
          : interpretation(label(card.row.label))
        : "只读航迹 · 可点击飞机更换对照机型",
    );
    draw(card, read, scale, axes);
  }
  function finding(readings, scale) {
    const [a, b] = readings,
      btn = $("lessonFix");
    const [ca, cb] = cards;
    const dif = a.m;
    const both = live() && $("lessonDirection").value === "both";
    let heading, explain, act, call;
    const fix = readings.findIndex((r) =>
      ["方位外", "俯仰外", "行间空隙"].includes(r.answer[0]),
    );
    const notch = readings.findIndex(
      (r) => r.m.window?.main || r.m.window?.zero,
    );
    const outside = readings.findIndex((r) => r.answer[0] === "速度窗外");
    if (readings.some((r) => r.m.dist > scale)) {
      heading = "目标在显示范围之外";
      explain = "调大标尺能显示远处目标。两块表的扫描周期和雷达功率保持原值。";
      act = "恢复自动标尺";
      call = () => {
        $("lessonScale").value = "0";
        render();
      };
    } else if (fix >= 0) {
      const c = cards[fix],
        r = readings[fix];
      const horizontal = r.answer[0] === "方位外";
      heading = c.side + (horizontal ? " 没扫到这个方位" : " 没扫到这个仰角");
      explain = horizontal
        ? "目标在 " +
          deg(r.m.bearing) +
          "，当前扇区 ±" +
          number(r.tx.width) +
          "°。" +
          (live()
            ? "对照天线中心，留意它是否指向目标。"
            : "拖动图中菱形，或改变扇区，比较覆盖与复扫时间。")
        : "目标仰角 " +
          deg(r.m.elevation) +
          "，当前扫描行覆盖 " +
          extent(r.tx).map(deg).join(" 至 ") +
          "。" +
          (live() ? "检查天线中心与仰角限位。" : "点右侧仰角尺改变目标高差。");
      const other = c.row?.patterns.find((id) => {
        const alt = { ...r.tx, ...c.lib.zones[id] };
        const [lo, hi] = extent(alt);
        return (
          id !== r.tx.pattern &&
          Math.abs(r.m.bearing) <= alt.width &&
          r.m.elevation >= lo &&
          r.m.elevation <= hi
        );
      });
      if (other && !c.steer) {
        const alt = c.lib.zones[other];
        act = c.side + " 换 ±" + number(alt.width) + "° × " + alt.bars + " 行";
        call = () => {
          c.following = false;
          c.zones.value = other;
          setZone(c, other);
        };
      } else if (!c.steer) {
        act = "移动 " + c.side + " 天线";
        call = () => c.aim.click();
      } else {
        const z = r.tx;
        explain =
          "天线已向目标偏转，仍受机械或电子限位约束。此模式方位限位 " +
          z.limits.join("° 至 ") +
          "°，俯仰限位 " +
          z.elevation.join("° 至 ") +
          "°。";
      }
    } else if (outside >= 0 || notch >= 0) {
      const idx = outside >= 0 ? outside : notch,
        c = cards[idx];
      const r = readings[idx];
      heading =
        c.side +
        (outside >= 0 ? " 的速度窗排除了目标" : " 的速度筛选会影响回波");
      explain =
        outside >= 0
          ? "对比速度条的白线与彩色区域。这里的筛选速度取自模式配置，可能与两机闭合速度不同。"
          : "横穿时，目标和地面回波的径向速度可能接近。橙区表示速度凹口，进入凹口不等于必然脱锁。";
      const next =
        c.menu.find((v) => label(v.label) === "SRC" && v !== c.row) ??
        c.menu.find((v) => {
          if (v === c.row) return false;
          const alt = catalog[c.t].scans[v.index];
          const w = velocityWindow(alt, r.m.closing, r.m.ground, r.m.slope);
          return (
            (!alt.doppler ||
              (w.speed >= alt.doppler[0] && w.speed <= alt.doppler[1])) &&
            !w.main &&
            !w.zero
          );
        });
      if (
        !both &&
        readings[1 - idx].next != null &&
        !readings[1 - idx].m.window.main &&
        !readings[1 - idx].m.window.zero
      ) {
        const pass = cards[1 - idx];
        const key = label(pass.row.label);
        if (key === "SRC" && notch >= 0)
          explain =
            "观察白线。相同横穿目标落在 " +
            c.side +
            " 的橙色抑制带，" +
            pass.side +
            " 的 SRC 没有这条速度凹口，下视时仍会受到地面回波影响。";
        else if (outside >= 0 && r.tx.beamRelative)
          explain =
            c.side +
            " 以地面回波为参照，目标筛选速度 " +
            speed(r.m.window.speed) +
            "，低于当前速度窗或超出上限。" +
            pass.side +
            " 的 " +
            key +
            " 让这个目标通过。";
      }
      if (next) {
        act = c.side + " 切到 " + label(next.label);
        call = () => {
          c.following = false;
          setMode(c, next);
        };
      }
    } else if (readings.some((r) => !r.tx || r.next == null)) {
      heading = "先排查几何和距离，再看模式";
      explain =
        "扫到目标需要同时满足方位、俯仰、距离和速度条件。点击机型或模式，保持这段航迹进行对照。";
    } else {
      const dt = a.tx.period - b.tx.period;
      heading =
        Math.abs(dt) < 0.01
          ? "两侧复扫周期相同"
          : (dt > 0 ? "B" : "A") +
            " 每轮少用 " +
            number(Math.abs(dt), 2) +
            " s";
      explain = both
        ? "此处左右各看对方。切到共用航迹后，两部雷达会从同一位置观察同一目标。"
        : "两部雷达都能覆盖目标。复扫周期表示扫完整个区域的时间，能否实际检出和建立跟踪还要看信号和工作模式。";
      if (both) {
        act = "共用 A 的航迹";
        call = () => {
          $("lessonDirection").value = "a";
          direction();
        };
      } else if (ca.t !== cb.t && ca.menu.length > 1) {
        act = "同机比模式";
        call = twin;
      }
    }
    if (
      !live() &&
      ca.t === cb.t &&
      a.tx &&
      b.tx &&
      a.tx.pattern !== b.tx.pattern &&
      a.next != null &&
      b.next != null &&
      a.m.dist <= scale &&
      notch < 0
    ) {
      explain =
        "同一机型。A 覆盖 ±" +
        number(a.tx.width) +
        "° × " +
        a.tx.bars +
        " 行，B 覆盖 ±" +
        number(b.tx.width) +
        "° × " +
        b.tx.bars +
        " 行。把目标拖到扇区边缘，观察覆盖与复扫时间的取舍。";
    }
    if (readings.some((r) => r.scene.rec?.contact && r.next == null)) {
      heading = "有实录接触，当前推演未覆盖";
      explain =
        "接触表可以保留旧航迹。复查当时的搜索区、天线中心和模式切换，单帧几何不足以判定脱锁。";
    }
    set($("lessonResult"), heading);
    set($("lessonAnswer"), explain);
    btn.hidden = !call;
    if (call) {
      set(btn, act);
      btn.onclick = call;
    } else btn.onclick = null;
    const md = live()
      ? "首见和指定按当前片段的记录计，受视角、留存和缺包影响，不能当作首次探测或锁定。跟随实录时使用可匹配的搜索模式与天线中心。未匹配、截获和跟踪帧用当前选择的搜索区复算。"
      : "示例中载机高度 4 km，速度 280 m/s。目标为 MiG-29，速度 260 m/s。";
    set(
      $("lessonLimits"),
      md +
        "　" +
        (both ? "双向距离 " : "目标斜距 ") +
        number(dif.dist) +
        " km · 闭合 " +
        speed(dif.closing) +
        "。图上光束为周期示意，非实际天线录像。数据取自 2.63.0.20 雷达配置。",
    );
  }

  let pointer;
  function bindScope(card) {
    const canvas = card.visual;
    const move = (e) => {
      if (!pointer || pointer.id !== e.pointerId || live()) return;
      const { top, bottom, left, right, scale, edge, up, heightOnly } = pointer;
      const rect = canvas.getBoundingClientRect();
      const fraction = clamp(
        (bottom - (e.clientY - rect.top)) / (bottom - top),
        0,
        1,
      );
      if (heightOnly) {
        $("adjustHeight").value =
          situation[1] * 1000 * Math.tan((2 * fraction - 1) * up * D);
      } else {
        $("adjustAz").value =
          (((e.clientX - rect.left - left) / (right - left)) * 2 - 1) * edge;
        $("adjustRange").value = Math.sqrt(
          max(1, (fraction * scale) ** 2 - (situation[2] / 1000) ** 2),
        );
      }
      updateInputs();
    };
    canvas.onpointerdown = (e) => {
      if (live() || !e.isPrimary || e.button !== 0 || !card.plot) return;
      const { top, bottom, left, right } = card.plot;
      if (e.offsetY < top || e.offsetY > bottom || e.offsetX < left) return;
      pointer = {
        ...card.plot,
        id: e.pointerId,
        heightOnly: e.offsetX > right + 6,
      };
      canvas.setPointerCapture(e.pointerId);
      move(e);
    };
    canvas.onpointermove = move;
    canvas.onlostpointercapture = () => {
      pointer = null;
      render();
    };
  }
  function draw(card, read, scale, axes) {
    const { m, tx, next } = read;
    const canvas = card.visual,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const c = canvas.getContext("2d"),
      r = Math.min(devicePixelRatio, 2);
    if (
      canvas.width !== Math.round(w * r) ||
      canvas.height !== Math.round(h * r)
    ) {
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    }
    c.setTransform(r, 0, 0, r, 0, 0);
    const small = w < 450,
      left = small ? 28 : 40,
      top = 35,
      right = w - (small ? 56 : 76),
      bottom = h - 70;
    const tone = colors[card.i];
    const ink = "#daeced",
      grid = "#243e4b";
    const line = (x1, y1, x2, y2, color, width = 1) => {
      c.beginPath();
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    };
    const box = (x1, y1, x2, y2, color) => {
      c.fillStyle = color;
      c.fillRect(x1, y1, x2 - x1, y2 - y1);
    };
    const txt = (
      s,
      x,
      y,
      color = dim,
      align = "left",
      size = small ? 10 : 11,
    ) => {
      c.font =
        "500 " +
        size +
        "px 'IBM Plex Mono',Consolas,'Microsoft YaHei',monospace";
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = "middle";
      c.fillText(s, x, y);
    };
    const pos = (a, b, p) => a + (b - a) * p;
    const { az: edge, el: up, velocity } = axes;
    card.plot = { left, top, right, bottom, edge, scale, up };
    const x = (angle) =>
      pos(left, right, clamp(0.5 + angle / (edge * 2), 0, 1));
    const y = (d) => pos(bottom, top, clamp(d / scale, 0, 1));
    const z = (el) => pos(bottom, top, clamp(0.5 + el / (2 * up), 0, 1));
    const datum = right + (small ? 18 : 28);
    const cursor =
      next == null || m.dist > scale || m.window?.main || m.window?.zero
        ? amber
        : ink;
    box(0, 0, w, h, "#08141d");
    txt("◇ " + number(m.dist) + " km", left - 12, 16, ink, "left", 12);
    txt("方位 " + deg(m.bearing), (left + right) / 2, 16, ink, "center");
    txt("俯仰 " + deg(m.elevation), w - 10, 16, ink, "right");
    for (let i = 0; i <= 8; i++) {
      const d = (i * scale) / 8;
      line(left, y(d), right, y(d), i % 2 ? "#152b36" : grid);
      if (!(i % 2)) txt(number(d), left - 6, y(d), dim, "right");
    }
    for (let j = -4; j <= 4; j++) {
      const v = (edge * j) / 4;
      line(x(v), top, x(v), bottom, j ? (j % 2 ? "#172c38" : grid) : "#60808b");
      if (!(j % 2)) txt(sign(v) + "°", x(v), bottom + 13, dim, "center");
    }
    box(datum - 6, top, datum + 6, bottom, "#172e3a");
    for (const a of [-up, 0, up]) {
      line(datum - 10, z(a), datum + 9, z(a), "#58727e");
      txt(sign(a, 0), datum + 12, z(a));
    }
    if (tx) {
      const center = tx.centerAz || 0;
      const l = x(center - tx.width),
        u = x(center + tx.width);
      const reach = Math.min(m.reach, tx.maxRange);
      box(l, y(reach), u, y(tx.minRange), tone + "14");
      c.setLineDash([4, 4]);
      line(l, top, l, bottom, tone + "af");
      line(u, top, u, bottom, tone + "af");
      c.setLineDash([]);
      if (reach < scale) line(l, y(reach), u, y(reach), tone + "a0", 1.3);
      const [lo, hi] = extent(tx);
      box(datum - 6, z(hi), datum + 6, z(lo), tone + "49");
      for (let i = 0; i < tx.bars; i++) {
        const el = clamp(
          (i - (tx.bars - 1) / 2) * tx.step + (tx.centerEl || 0),
          ...tx.elevation,
        );
        if (Math.abs(el) <= up)
          line(datum - 6, z(el), datum + 6, z(el), tone + "99");
      }
      const az = x(m.beam.az),
        beamZ = z(m.beam.elevation);
      const trail = clamp(
        az +
          (sweepFraction(m.beam.row, 0) ? 1 : -1) * Math.min(72, (u - l) / 2),
        l,
        u,
      );
      const fade = c.createLinearGradient(trail, 0, az, 0);
      fade.addColorStop(0, tone + "00");
      fade.addColorStop(1, tone + "36");
      box(trail, y(reach), az, y(tx.minRange), fade);
      line(az, top, az, bottom, tone, 1.6);
      line(datum - 11, beamZ, datum + 7, beamZ, tone, 2);
      txt("行 " + (m.beam.row + 1) + "/" + tx.bars, left + 6, top + 12, tone);
    }
    const px = x(m.bearing),
      py = y(m.dist);
    c.setLineDash([3, 4]);
    line(px, py, px, bottom, cursor + "79");
    line(left, py, px, py, cursor + "79");
    c.setLineDash([]);
    c.beginPath();
    c.moveTo(px, py - 6);
    c.lineTo(px + 6, py);
    c.lineTo(px, py + 6);
    c.lineTo(px - 6, py);
    c.closePath();
    c.fillStyle = "#091019";
    c.fill();
    c.strokeStyle = cursor;
    c.lineWidth = 2;
    c.stroke();
    if (m.state === "扫中" && m.dist <= scale) {
      c.beginPath();
      c.arc(px, py, 11, 0, Math.PI * 2);
      c.strokeStyle = tone;
      c.stroke();
    }
    const targetZ = z(m.elevation);
    line(datum - 11, targetZ, datum + 9, targetZ, cursor, 2.5);
    const y1 = h - 26,
      y2 = h - 16;
    const lo = left,
      hi = w - 22;
    const v = (n) => pos(lo, hi, clamp(0.5 + n / (velocity * 2), 0, 1));
    const win = m.window;
    box(lo, y1, hi, y2, "#1d3241");
    if (tx && win) {
      if (tx.doppler)
        box(v(tx.doppler[0]), y1, v(tx.doppler[1]), y2, tone + "6b");
      const notch = (center, span) => {
        if (span > 0)
          box(v(center - span / 2), y1, v(center + span / 2), y2, amber);
      };
      if (m.slope < tx.elevationCap) notch(win.center, tx.notch);
      notch(0, tx.zero);
      line(v(0), y1 - 3, v(0), y2 + 3, "#90a6b0");
      line(v(win.speed), y1 - 4, v(win.speed), y2 + 4, ink, 2.5);
      txt("筛选速度 " + speed(win.speed), lo - 12, y1 - 12, ink);
      txt(
        tx.doppler ? "彩色通过　橙色抑制" : "未配置速度窗",
        hi,
        y1 - 12,
        dim,
        "right",
      );
    }
    txt("−" + velocity, lo - 12, h - 7);
    txt("0", v(0), h - 7, dim, "center");
    txt("+" + velocity + " m/s", hi + 8, h - 7, dim, "right");
  }

  let pending = false;
  function render() {
    if (!visible || !situation || pending) return;
    const scenes = geometry();
    if (!scenes.length) return;
    const readings = cards.map((card, i) => reading(card, scenes[i]));
    const dist = max(...readings.map((r) => r.m.dist));
    const scale =
      pointer?.scale ||
      parseInt($("lessonScale").value, 10) ||
      [10, 20, 40, 80, 160, 320, 640].find((v) => dist <= v * 0.88) ||
      640;
    const axis = (options, required) =>
      options.find((v) => required <= v) ?? options.at(-1);
    const axes = {
      az:
        pointer?.edge ??
        axis(
          [60, 90, 180],
          max(
            ...readings.map(({ m, tx }) =>
              max(
                Math.abs(m.bearing),
                Math.abs(tx?.centerAz || 0) + (tx?.width || 0),
              ),
            ),
          ),
        ),
      el:
        pointer?.up ??
        axis(
          [30, 60, 90],
          max(
            ...readings.map(({ m, tx }) =>
              max(
                Math.abs(m.elevation),
                ...(tx ? extent(tx).map(Math.abs) : []),
              ),
            ),
          ),
        ),
      velocity: axis(
        [650, 1000, 1500, 2500],
        max(...readings.map(({ m }) => Math.abs(m.window?.speed || 0))),
      ),
    };
    for (const [i, c] of cards.entries())
      updateCard(c, readings[i], scale, axes);
    finding(readings, scale);
    if (live()) {
      $("lessonTime").value = lesson.t;
      set(
        $("lessonClock"),
        clock(lesson.t) + "." + (Math.floor(lesson.t * 10 + 1e-5) % 10),
      );
      if (!$("radarLog").hidden)
        $("logLanes").style.setProperty(
          "--time",
          (100 * (lesson.t - lesson.start)) / (lesson.end - lesson.start) + "%",
        );
    }
    if (animating && !raf) raf = requestAnimationFrame(tick);
  }
  function tick(ms) {
    raf = 0;
    if (!visible || !animating) return;
    const dt = prev ? clamp((ms - prev) / 1000, 0, 0.1) : 0;
    prev = ms;
    if (live()) {
      lesson.t = min(lesson.end, lesson.t + dt);
      if (lesson.t >= lesson.end) pause();
    } else elapsed += dt;
    render();
  }
  function pause() {
    animating = false;
    prev = 0;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    set($("lessonPlay"), live() ? "播放片段" : "播放扫描");
  }
  function play() {
    if (live() && lesson.t >= lesson.end) lesson.t = lesson.start;
    animating = true;
    set($("lessonPlay"), "暂停");
    render();
  }
  function updateInputs() {
    situation = ids.map((k) => +$("adjust" + k).value);
    const [az, range, height, aspect] = situation;
    const values = [
      deg(az),
      range + " km",
      meters(height),
      aspect === 0
        ? "迎头"
        : aspect === 180
          ? "尾追"
          : aspect === 90
            ? "横穿"
            : aspect + "°",
    ];
    ids.forEach((k, i) => set($("value" + k), values[i]));
    render();
  }
  function directions() {
    const { a, b } = lesson;
    const dir = $("lessonDirection").value;
    return dir === "a" ? [a, a] : dir === "b" ? [b, b] : [a, b];
  }
  function direction() {
    pending = true;
    const pair = directions();
    for (const [i, c] of cards.entries()) {
      const f = pair[i],
        g = f === lesson.a ? lesson.b : lesson.a;
      const rec = observed(f, g, lesson.t);
      const t = i && pair[0] === pair[1] ? g.t : f.t;
      select(
        c,
        t,
        t === f.t ? rec?.entry?.index : null,
        t === f.t ? rec?.pattern : null,
      );
      c.following = t === f.t && !!f.radar.length && pair.indexOf(f) === i;
    }
    pending = false;
    displayTitle();
    render();
  }
  function displayTitle() {
    const trace = live();
    root.classList.toggle("live", trace);
    for (const card of cards)
      card.visual.title = trace
        ? "按实录位置复算，拖动上方时间轴切换时刻"
        : "拖动图内目标调整方位和距离，右侧仰角尺可改变高差";
    $("lessonTimeline").hidden = !trace;
    $("radarLog").hidden = !trace || !$("logLanes").childElementCount;
    $("lessonGeometry").hidden = !!trace;
    $("lessonReal").hidden = !lesson;
    $("lessonDemo").hidden = trace;
    if (!trace) set($("lessonDemo"), demos[exercise][0]);
    const both = trace && $("lessonDirection").value === "both";
    const name = both ? "双向雷达复盘" : "同一目标，两部雷达";
    set($("lessonTitle"), name);
    set(
      $("lessonLabel"),
      trace
        ? "REPLAY　 /　" + lesson.a.tag + "　↔　" + lesson.b.tag
        : "RADAR SCHOOL　 /　空中搜索",
    );
    for (const [i, btn] of [...$("lessonPresets").children].entries()) {
      btn.setAttribute(
        "aria-pressed",
        String((i === exercises.length ? -1 : i) === exercise),
      );
    }
  }
  function preset(index) {
    pause();
    exercise = index;
    displayTitle();
    $("lessonScale").value = "0";
    if (live()) {
      buildLog();
      $("lessonTime").min = lesson.start;
      $("lessonTime").max = lesson.end;
      $("lessonDirection").value = "both";
      direction();
      pause();
    } else {
      elapsed = 0;
      if (cards.some((c) => !c.menu.length)) {
        pending = true;
        cards.forEach((c, i) => select(c, defaults[i]));
        pending = false;
      }
      cards.forEach((c) => {
        c.steer = false;
        c.following = false;
      });
      ids.forEach((k, i) => ($("adjust" + k).value = exercises[index][i]));
      updateInputs();
      if (visible && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        play();
    }
  }
  function demonstrate() {
    const [, ...pair] = demos[exercise];
    pending = true;
    for (const [i, [plane, mode, index]] of pair.entries()) {
      const t = defaults[plane];
      const option = searchMenu(catalog[t]).find((m) => m.label === mode);
      select(cards[i], t, option.index, option.patterns[index]);
    }
    pending = false;
    preset(exercise);
  }
  function twin() {
    if (live() && $("lessonDirection").value === "both")
      $("lessonDirection").value = "a";
    const [left, right] = cards;
    const other =
      left.menu.find((m) => m !== left.row && m.label === "SRC") ??
      left.menu.find((m) => m !== left.row);
    select(right, left.t, other?.index);
    displayTitle();
    render();
  }
  function clear() {
    pause();
    pending = true;
    lesson = null;
    exercise = 0;
    $("logLanes").replaceChildren();
    $("firstSeen").replaceChildren();
    $("logLanes").style.removeProperty("--time");
    $("logNext").onclick = $("logPrev").onclick = $("lessonFix").onclick = null;
    for (const key of [
      "lessonClock",
      "lessonResult",
      "lessonAnswer",
      "lessonLimits",
      "logRange",
      "lessonFix",
    ])
      set($(key), "");
    $("lessonTime").min = $("lessonTime").max = $("lessonTime").value = 0;
    cards.forEach((c, i) => {
      set(c.trace.firstChild, "");
      c.trace.hidden = true;
      set(c.advice, "");
      set(c.state, "");
      c.visual.width = 0;
      c.get("plane-selector").querySelector("canvas").width = 0;
      select(c, defaults[i]);
    });
    preset(0);
    pending = false;
    pause();
  }
  function init(query, restore, pick) {
    back = restore;
    choose = pick;
    const modes = new Set(aircraft.flatMap(({ d }) => modeNames(d)));
    $("filterMode").append(
      new Option("全部模式", ""),
      ...[...modes].sort().map((name) => new Option(name, name)),
    );
    for (let i = 0; i < 2; i++) {
      build(i);
      const t = lookup(query.get("plane" + i)) ?? defaults[i];
      select(
        cards[i],
        t,
        query.has("mode" + i) ? Number(query.get("mode" + i)) : null,
      );
    }
    for (const [term, detail] of Object.entries(terms)) {
      const li = document.createElement("div");
      const key = document.createElement("strong");
      key.textContent = term;
      li.append(key, detail);
      $("lessonTerms").append(li);
    }
    ids.forEach((k) => {
      $("adjust" + k).oninput = updateInputs;
    });
    for (const b of $("lessonPresets").querySelectorAll("button[data-ex]"))
      b.onclick = () => preset(+b.dataset.ex);
    $("lessonReal").onclick = () => preset(-1);
    $("lessonDirection").onchange = direction;
    $("returnMoment").onclick = () => back(lesson);
    $("lessonTime").oninput = () => seekLesson(+$("lessonTime").value);
    $("lessonScale").onchange = render;
    $("lessonTwin").onclick = twin;
    $("lessonDemo").onclick = demonstrate;
    $("lessonPlay").onclick = () => (animating ? pause() : play());
    new ResizeObserver(() => {
      if (visible) {
        for (const c of cards)
          c.model?.draw(
            c.get("plane-selector").querySelector("canvas"),
            c.i ? -0.82 : 0.82,
            0.58,
          );
        render();
      }
    }).observe($("instruments"));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pause();
    });
    preset(0);
  }
  function show(on) {
    visible = on;
    root.hidden = !on;
    if (!on) {
      pause();
      return;
    }
    if (!live() && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      play();
    else render();
  }
  const searchMenu = (d) =>
    (radarModes[d.sensor]?.menu ?? []).filter(
      (m) => m.index != null && d.scans[m.index]?.air !== false,
    );
  function modeNames(d) {
    return searchMenu(d).map((m) => label(m.label));
  }
  function changePlane(side, t, mode) {
    const item = searchMenu(catalog[t]).find((m) => label(m.label) === mode);
    select(cards[side], t, item?.index);
    render();
  }
  function attach(source) {
    lesson = source;
    preset(-1);
  }
  return {
    init,
    visible: show,
    changePlane,
    aircraft,
    modeNames,
    observed,
    records,
    attach,
    clear,
    pause,
  };
})();
