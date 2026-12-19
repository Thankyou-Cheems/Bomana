(() => {
  const { clock, palette, speed, short } = Theater;
  const { state, segmentAt, windowFor, alternatives, defaults, movement } =
    AirBattle;
  const query = new URLSearchParams(location.search);
  const denmarkChapters = [
    [34.748, "起飞编队", "两队从机场起飞", 139, 137],
    [156, "首次交汇", "F-14A 高空接敌", 137, 135],
    [218, "连续击坠", "F/A-18C 俯冲切入", 139, 121],
    [256, "低空缠斗", "F/A-18C 转入低空", 139, 122],
    [355, "近距混战", "低空追逐与盘旋", 130, 138],
    [402, "最后交锋", "友军误击与最后交锋", 118, 139],
  ];
  const denmarkCuts = [
    ...denmarkChapters.map(([t, , , a, b]) => [t, a, b]),
    [212, 116, 136],
    [215, 114, 132],
    [246, 139, 128],
    [249, 139, 131],
    [324, 139, 120],
    [339, 139, 124],
    [371, 118, 130],
    [417, 118, 123],
    [425.598, 118, 145],
  ].sort((a, b) => a[0] - b[0]);
  const available = catalog
    .map((d, t) => ({ d, t }))
    .filter(
      ({ d }) =>
        !d.ground &&
        d.shape !== "heli" &&
        hangarProfiles[d.code]?.[2] !== "heli" &&
        (d.scans.length || d.length),
    );
  let chapters = denmarkChapters,
    cuts = denmarkCuts,
    library = AirBattle.library;
  let db,
    mode,
    current = 234,
    watched = [],
    auto = true,
    animating = false,
    last = 0;
  let settings,
    runs = [],
    which = 1,
    elapsed = 0,
    pickerSide = 0,
    needFrame = false,
    feed = [],
    simEvents = [];
  let stamp = 0,
    beams = true,
    lastView,
    ending = false;
  const rates = { replay: "4", match: "1" };
  const get = (id) => db.flights.get(id);
  const replay = () => mode === "replay";
  const button = (title, fn, cls) => {
    const b = document.createElement("button");
    b.textContent = title;
    b.onclick = fn;
    if (cls) b.className = cls;
    return b;
  };
  const node = (tag, label, cls) => {
    const el = document.createElement(tag);
    if (label != null) el.textContent = label;
    if (cls) el.className = cls;
    return el;
  };
  const label = (id, full = false) => {
    const f = get(id);
    return f.tag + "  " + (full ? catalog[f.t].name : short(f.t));
  };
  const eventType = (e) =>
    e.friendly
      ? "友军误击"
      : e.uncredited
        ? "未计分"
        : !e.source
          ? "无归属"
          : "击坠";
  function weapon(id) {
    if (!id) return "弹种未载";
    const name = combatKit?.rounds.find((r) => r.id === id)?.name;
    if (name)
      return name.replace(/ ·.*/, "").split(/ 麻雀| 响尾蛇| AMRAAM| 空对空/)[0];
    return id
      .replace(/^(us|uk|fr|su)_/, "")
      .replaceAll("_", " ")
      .toUpperCase();
  }
  const formatEvent = (e) =>
    !e.source
      ? label(e.target) + " 损失 · 战报未列攻击方"
      : label(e.source) +
        " → " +
        label(e.target) +
        "  /  " +
        weapon(e.weapon) +
        (e.friendly || e.uncredited ? " · " + eventType(e) : "");
  const start = () => (replay() ? db.start : 0);
  const end = () => (replay() ? db.end : runs[which].duration);
  const second = () => (replay() ? current : elapsed);
  const refresh = () => {
    if (needFrame || !inMission() || !db) return;
    needFrame = true;
    requestAnimationFrame(tick);
  };
  function seek(v) {
    const t = clamp(v, start(), end());
    if (replay()) {
      current = t;
      if (auto) {
        if (!db.local && ending !== t >= 425.598) {
          ending = t >= 425.598;
          Theater.overview(ending);
        }
        const [, a, b] = cuts.findLast(([at]) => at <= t) || cuts[0];
        if (watched[0] !== a || watched[1] !== b) setWatch(a, b);
      }
    } else elapsed = t;
    refresh();
  }
  let stopAt = null;
  function play(on) {
    stopAt = null;
    animating = on;
    if (on && second() >= end()) seek(start());
    last = performance.now();
    refresh();
  }
  function jump(t, go = false) {
    seek(t);
    play(go);
  }
  function tick(ms) {
    needFrame = false;
    if (!inMission() || !db) return;
    if (animating) {
      const t =
        second() + clamp((ms - last) / 1000, 0, 0.2) * Number($("rate").value);
      last = ms;
      const limit = stopAt ?? end();
      if (t >= limit) {
        animating = false;
        stopAt = null;
      }
      seek(min(t, limit));
    }
    const now = second(),
      duration = end();
    $("roll").textContent = animating
      ? "Ⅱ 暂停"
      : now >= duration
        ? "↺ 重播"
        : "▶ 播放";
    $("playhead").textContent = clock(now) + " / " + clock(duration);
    $("scrub").min = start();
    $("scrub").max = duration;
    $("scrub").value = now;
    $("scrub").setAttribute("aria-valuetext", clock(now));
    Theater.controls();
    if (replay()) paintReplay();
    else paintRun();
  }
  function setWatch(a, b) {
    watched = [a, b];
    traceRadar();
    stopAt = null;
    for (let i = 0; i < 2; i++) {
      const f = get(watched[i]);
      $("watch" + i).value = f.id;
      $("pilot" + i).style.setProperty("--side", palette[f.team]);
    }
    if ($("eventScope").value === "watched") makeFeed();
    updateLegend(watched.map((id) => get(id)));
  }
  function updateLegend(items) {
    $("legendAir").replaceChildren(
      ...items.map((f) => {
        const item = node("span", short(f.t));
        item.style.color = palette[f.team];
        return item;
      }),
    );
  }
  function nearest(id) {
    const f = get(id),
      u = state(f, current);
    if (!u) return;
    let dist = Infinity,
      found;
    for (const other of db.flights.values()) {
      if (other.team === f.team) continue;
      const p = state(other, current);
      if (p && AirBattle.gap(u, p) < dist) {
        found = other.id;
        dist = AirBattle.gap(u, p);
      }
    }
    return found;
  }
  function selectPlane(id, side = 0) {
    if (!replay()) return;
    const a = side ? watched[0] : id;
    const b = side ? id : (nearest(a) ?? watched[1]);
    if (a === b) {
      setWatch(watched[1], watched[0]);
      return;
    }
    auto = false;
    setWatch(a, b);
    refresh();
  }
  let summaries;
  const flightInfo = $("flightHelp").textContent;
  const normalHead = [...$("flightHead").children].map((e) => e.textContent);
  function listFlights() {
    summaries ??= AirBattle.summarize(db);
    const term = normalize($("flightQuery").value);
    const items = summaries.filter(({ flight: f }) =>
      normalize(label(f.id, true) + " " + catalog[f.t].code).includes(term),
    );
    const turns = $("flightMoment").value === "turn";
    $("flights").classList.toggle("turns", turns);
    const columns = turns
      ? ["席位 / 机型", "转向 °", "Δ km/h", "Δ 能高 m"]
      : normalHead;
    $("flightHead").replaceChildren(...columns.map((v) => node("span", v)));
    $("flightHelp").textContent = turns
      ? "在每架飞机连续飞行的 5 秒里，找出前后速度方向夹角最大的一段，列出同期速度和能量高度的变化。两端速度均须达到 50 m/s。点击回放这 5 秒，按本局表现排序。"
      : flightInfo;
    if (turns)
      items.sort((a, b) => (b.turn?.angle ?? -1) - (a.turn?.angle ?? -1));
    $("flightList").replaceChildren(
      ...items.map((row) => {
        const f = row.flight;
        const option = button(
          "",
          () => {
            const key = $("flightMoment").value;
            let t = turns ? row.turn.t - 5 : row[key];
            if ((key === "busy" || key === "first") && !row.count) t = row.near;
            t ??= row.peak;
            if (!state(f, t)) t = row.near ?? row.peak;
            current = t;
            auto = false;
            const opponent =
              nearest(f.id) ??
              summaries.find((a) => a.flight.team !== f.team).flight.id;
            setWatch(f.id, opponent);
            Theater.reset();
            jump(t, turns);
            if (turns) {
              $("quantity").value = "turn";
              $("rate").value = "1";
              stopAt = row.turn.t;
            }
            $("flights").close();
            $("theater").scrollIntoView({ block: "nearest" });
          },
          "flight-grid",
        );
        const name = node("span", label(f.id));
        name.style.color = palette[f.team];
        option.title =
          label(f.id, true) +
          " · " +
          (row.first
            ? "首次进入 10 km " + clock(row.first)
            : "没有 10 km 内的对手");
        const values = turns
          ? row.turn
            ? [
                row.turn.angle.toFixed(1),
                signed(row.turn.delta),
                signed(row.turn.energy),
              ]
            : ["—", "—", "—"]
          : [
              Math.round(row.height * 1000),
              Math.round(row.speed * 3.6),
              row.count,
              f.kills,
            ];
        option.disabled = turns && !row.turn;
        option.append(name, ...values.map((v) => node("span", v)));
        return option;
      }),
    );
    if (!items.length)
      $("flightList").append(node("p", "未找到该机型或席位。"));
  }
  function nearby(field, own) {
    const traffic = $("traffic");
    traffic.hidden = !own;
    if (!own) return;
    const neighbors = field
      .filter((f) => f.id !== own.id)
      .map((f) => ({ f, range: AirBattle.gap(own, f.u) }))
      .sort((a, b) => a.range - b.range);
    const n = neighbors.filter((v) => v.range <= 10);
    const foes = n.filter((v) => v.f.team !== own.team).length;
    const opponents = neighbors.filter((v) => v.f.team !== own.team);
    $("pressure").textContent =
      "10 km 内　友机 " +
      (n.length - foes) +
      "  /  对手 " +
      foes +
      (opponents.length
        ? "　最近 " + opponents[0].range.toFixed(1) + " km"
        : "");
    $("nearest").disabled = !opponents.length;
    if (!traffic.open) return;
    const box = $("contacts");
    const first = opponents.slice(0, 5);
    const key = first.map((p) => p.f.id).join("/");
    if (box.dataset.order !== key) {
      box.dataset.order = key;
      box.replaceChildren(
        ...first.map(({ f }) => {
          const b = button("", () => {
            selectPlane(f.id, 1);
            play(false);
          });
          const title = node("span", label(f.id));
          title.style.color = palette[f.team];
          b.append(title, node("span"));
          return b;
        }),
      );
    }
    first.forEach(({ f, range }, i) => {
      box.children[i].lastChild.textContent =
        range.toFixed(2) + " km  /  " + signed((f.u.y - own.y) * 1000) + " m";
      box.children[i].classList.toggle("on", f.id === watched[1]);
    });
  }
  function setupReplay() {
    $("chapters").replaceChildren(
      ...chapters.map(([t, name]) => {
        const b = button("", () => {
          auto = true;
          Theater.reset();
          jump(t);
        });
        b.append(node("span", clock(t)), name);
        return b;
      }),
    );
    $("watchers").replaceChildren(
      ...[0, 1].map((i) => {
        const div = node("div", null, "pilot");
        div.id = "pilot" + i;
        const row = node("div", null, "id-line");
        const select = node("select", null, "watch");
        select.id = "watch" + i;
        const title = i ? "对照" : "跟随";
        select.setAttribute("aria-label", title + "飞机");
        for (const team of [0, 1]) {
          const group = node("optgroup");
          group.label = team ? "B 队" : "A 队";
          for (const f of db.flights.values())
            if (f.team === team)
              group.append(new Option(label(f.id, true), f.id));
          select.append(group);
        }
        select.onchange = () => {
          const id = Number(select.value);
          if (id === watched[1 - i]) {
            auto = false;
            setWatch(watched[1], watched[0]);
            refresh();
          } else selectPlane(id, i);
        };
        const stats = node("div", null, "instruments");
        stats.id = "reading" + i;
        row.append(node("span", title), select);
        div.append(row, stats);
        return div;
      }),
    );
    $("flightStats").replaceChildren(
      ...["双机距离", "闭合速度", "高度差"].map((name, i) => {
        const item = node("div", name);
        const value = node("span");
        value.id = "stat" + i;
        item.append(value);
        return item;
      }),
    );
    makeFeed();
  }
  const ammo = {
    aim_7p: "AIM-7P",
    aim_9l: "AIM-9L",
    cm: "对抗措施",
    gun: "机炮",
    ptb_fuse: "副油箱",
  };
  function actionText(e) {
    if (e.tag === "ptb_fuse") return "抛副油箱";
    if (e.tag === "gun") return "机炮消耗 " + e.count + " 发";
    if (e.tag === "cm") return "对抗措施 × " + e.count;
    return "触发 " + ammo[e.tag] + " · 挂点 " + e.slot;
  }
  const precise = (t) =>
    clock(t) + "." + String(Math.round(t * 1000) % 1000).padStart(3, "0");
  function actionRow(e) {
    const row = button("", () => {
      Theater.reset();
      current = e.t;
      auto = false;
      const alt = nearest(db.owner) ?? watched.find((id) => id !== db.owner);
      setWatch(db.owner, alt);
      jump(e.t);
    });
    row.title =
      (e.from === e.t ? "" : precise(e.from) + " – ") +
      precise(e.t) +
      "  A26  " +
      actionText(e);
    row.append(
      node("time", clock(e.t)),
      node("span", actionText(e), "action-event"),
      node(
        "small",
        e.tag === "gun" ? "区间末" : e.tag === "cm" ? "投放" : "A26",
      ),
    );
    return row;
  }
  function inventory() {
    const target = $("loadout"),
      show = !db.local && watched.includes(db.owner);
    target.hidden = !show;
    if (!show) return;
    const remaining = { ...db.actions.supply };
    for (const e of db.actions.events) {
      if (e.t > current) break;
      remaining[e.tag] -= e.count;
    }
    const key = Object.values(remaining).join(",");
    if (target.dataset.stock === key) return;
    target.dataset.stock = key;
    const head = button("A26 实战挂载  ›", () => {
      $("eventScope").value = "owner";
      makeFeed();
      $("eventScope").scrollIntoView({ block: "nearest" });
      refresh();
    });
    head.title = "查看录制者的发射与战报";
    target.replaceChildren(
      head,
      ...["aim_7p", "aim_9l", "cm", "gun"].map((tag) => {
        const item = node("div", tag === "cm" ? "对抗措施" : ammo[tag]);
        item.append(
          node("span", remaining[tag] + " / " + db.actions.supply[tag]),
        );
        return item;
      }),
    );
  }
  function makeFeed() {
    const scope = $("eventScope").value;
    const pilot = scope === "owner" ? [db.owner] : watched;
    feed =
      scope === "trigger"
        ? []
        : db.events.filter(
            (e) =>
              scope === "all" ||
              pilot.some((id) => id === e.source || id === e.target),
          );
    if (
      scope === "owner" ||
      scope === "trigger" ||
      scope === "all" ||
      watched.includes(db.owner)
    )
      feed.push(...db.actions.bursts);
    feed.sort((a, b) => a.t - b.t);
    const rows = feed.map((e) => {
      if (e.tag) return actionRow(e);
      const row = button("", () => {
        auto = false;
        Theater.reset();
        setWatch(
          e.source ?? e.target,
          e.source
            ? e.target
            : [...db.flights.values()].find(
                (f) => f.team !== get(e.target).team,
              ).id,
        );
        jump(e.t);
      });
      const txt = node("span");
      if (e.source) {
        const src = node("span", short(get(e.source).t));
        src.style.color = palette[get(e.source).team];
        txt.append(src, " → ");
      }
      const target = node("span", short(get(e.target).t));
      target.style.color = palette[get(e.target).team];
      txt.append(target);
      row.title = formatEvent(e);
      row.append(
        node("time", clock(e.t)),
        txt,
        node(
          "small",
          e.friendly || e.uncredited || !e.source
            ? eventType(e)
            : weapon(e.weapon),
          e.friendly || e.uncredited ? "warn" : "",
        ),
      );
      return row;
    });
    $("combatFeed").replaceChildren(
      ...(rows.length ? rows : [node("small", "所选席位没有相关战报。")]),
    );
  }
  function mark(container, events, t) {
    const index = events.findLastIndex((e) => e.t <= t);
    const active = container.children[index];
    const old = container.querySelector(".active");
    if (old !== active) {
      old?.classList.remove("active");
      active?.classList.add("active");
      if (container.id !== "chapters" && active)
        container.scrollTop = active.offsetTop - 36;
    }
  }
  const flight = (f, t) => {
    const u = state(f, t);
    if (!u) return null;
    const since = t - segmentAt(f, t).start;
    return {
      ...f,
      u,
      past: (age) => (age <= since ? state(f, t - age) : null),
    };
  };
  const signed = (n) =>
    Math.round(n) > 0 ? "+" + Math.round(n) : String(Math.round(n));
  function paintReplay() {
    const field = [...db.flights.values()]
      .map((f) => flight(f, current))
      .filter(Boolean);
    const idx = chapters.findLastIndex(([t]) => t <= current);
    const chapter = chapters[max(0, idx)];
    $("sector").textContent = db.local
      ? "LOCAL  /  匿名回放  ·  " + db.flights.size + " 架"
      : "AIR RB  /  丹麦  ·  玩家回放";
    $("chapter").textContent =
      auto && !db.local && current >= 425.598
        ? "终局  /  6 : 0"
        : auto
          ? chapter[2]
          : label(watched[0]) + " 视角";
    $("director").classList.toggle("on", auto);
    const selected = watched.map(get);
    const poses = selected.map((f) => state(f, current));
    const recent = db.events.filter(
      (e) => e.t <= current && current - e.t <= 2.6,
    );
    const latest = recent.at(-1);
    const action =
      watched.includes(db.owner) &&
      db.actions.bursts.findLast((e) => current >= e.t && current - e.t <= 2);
    inventory();
    const marks = recent
      .map((e) => ({ u: state(get(e.target), e.t), team: get(e.target).team }))
      .filter((v) => v.u);
    Theater.render({ planes: field, focus: watched, events: marks });
    $("available").textContent =
      field.length +
      " 架有航迹  /  " +
      [0, 1]
        .map(
          (team) =>
            (team ? "B " : "A ") +
            [...db.flights.values()].filter(
              (f) => f.team === team && f.death > current,
            ).length,
        )
        .join("   ") +
      "  ·  模型放大";
    mark(
      $("chapters"),
      chapters.map(([t]) => ({ t })),
      current,
    );
    mark($("combatFeed"), feed, current);
    const missing = [];
    poses.forEach((p, i) => {
      const f = selected[i];
      const empty =
        f.death < current
          ? "已损失"
          : f.segments[0].start > current
            ? "尚无航迹"
            : "航迹中断";
      if (!p) missing.push(f.tag + " " + empty);
      const lines = p
        ? [
            Math.round(p.y * 1000) + " m",
            Math.round(speed(p) * 3.6) + " km/h",
            signed(p.climb) + " m/s",
          ]
        : [empty];
      const readout = $("reading" + i);
      if (readout.dataset.reading !== lines.join("/")) {
        readout.dataset.reading = lines.join("/");
        readout.replaceChildren(...lines.map((s) => node("span", s)));
      }
      if (!p && current < f.death) {
        const next = f.segments.find((s) => s.start > current);
        if (next && !readout.querySelector("button"))
          readout.append(
            button("跳至 " + clock(next.start), () => jump(next.start)),
          );
      } else if (!p && !readout.querySelector("button")) {
        readout.append(
          button("回看损失前", () =>
            jump(max(f.segments[0].start, f.death - 12)),
          ),
        );
      }
    });
    const both = poses.every(Boolean),
      match = both ? movement(...poses) : null;
    const stats = match
      ? [
          match.range.toFixed(2) + " km",
          signed(match.closing) + " m/s",
          signed(match.height) + " m",
        ]
      : ["—", "—", "—"];
    stats.forEach((v, i) => ($("stat" + i).textContent = v));
    $("nearest").disabled = !poses[0];
    const [a, b] = selected;
    const rec = RadarClass.observed(a, b, current);
    $("radarLinkTitle").textContent = rec
      ? "实录 · " + rec.label
      : "看懂这次扫描";
    $("recordedPair").textContent = rec
      ? rec.detail
      : both
        ? "同一目标，换模式或换雷达看覆盖差异"
        : "请跳到两机都有航迹的时刻";
    $("learnMoment").disabled = !both;
    nearby(field, poses[0]);
    const clip = windowFor(...selected, current);
    $("branch").disabled = !clip;
    $("branch").textContent = clip
      ? "片段换机 ↗"
      : selected[0].team === selected[1].team
        ? "当前为同阵营"
        : selected.some((f) => f.airborne > current)
          ? "等待双方起飞"
          : "双机航迹不足";
    $("maneuver").textContent =
      auto && !db.local && current >= 425.598
        ? "回放尾声　A 队剩余 6 架，B 队全部损失"
        : action && (!latest || latest.t < action.t)
          ? (action.from === action.t
              ? precise(action.t)
              : precise(action.from) + "–" + precise(action.t)) +
            "  A26 " +
            actionText(action)
          : latest
            ? precise(latest.t) + "　" + formatEvent(latest)
            : missing.length
              ? missing.join("  ·  ")
              : match.range.toFixed(1) +
                " km　" +
                (match.closing >= 0 ? "接近" : "远离") +
                " " +
                Math.abs(Math.round(match.closing)) +
                " m/s　高差 " +
                Math.abs(Math.round(match.height)) +
                " m";
    Theater.chart({
      key: "r" + stamp + "/" + watched.join(","),
      start: db.start,
      end: db.end,
      now: current,
      series: selected.map((f) => ({
        team: f.team,
        at: (t) => state(f, t),
        segment: (t) => segmentAt(f, t),
      })),
      markers: [
        ...radarChanges.map((e) => ({ t: e.t, color: "#9da9ff" })),
        ...db.events
          .filter(
            (e) => watched.includes(e.source) || watched.includes(e.target),
          )
          .map((e) => ({
            t: e.t,
            color: e.friendly ? "#ffc55f" : palette[get(e.target).team],
          })),
        ...(watched.includes(db.owner)
          ? db.actions.events
              .filter((e) => e.tag.startsWith("aim"))
              .map((e) => ({ t: e.t, color: "#f3c477" }))
          : []),
      ],
    });
  }
  let replacement, base;
  const sourceChoice = (id) => defaults(get(id).t);
  function speedNote(peak, go) {
    if (!peak) return node("span", "缺少限速数据");
    const multi = peak.sets.length > 1;
    const exceed = peak.ratio > 1;
    const ratio = (peak.ratio * 100).toFixed(1) + "%";
    const label = exceed ? "超过速度上限" : "速度占限峰值";
    const p = peak;
    const limits = peak.sets.map(([v, m]) => v + " km/h · M" + m).join(" / ");
    const sweep = multi
      ? peak.partial.strict > 1 && !exceed
        ? " · 部分翼位超限"
        : " · 取最宽松翼位"
      : "";
    const caption = label + " " + ratio + sweep + "　" + clock(p.time) + " ↗";
    const b = button(
      caption,
      () => {
        $("quantity").value = "limit";
        go(p.time);
        if (innerWidth <= 920)
          $("theater").scrollIntoView({ block: "nearest" });
      },
      "limit-note" + (peak.partial.strict > 1 ? " exceeded" : ""),
    );
    b.title =
      "表速约 " +
      Math.round(p.ias) +
      " km/h · M" +
      p.mach.toFixed(2) +
      "　游戏上限 " +
      limits;
    return b;
  }
  function configureSwap(t) {
    replacement = defaults(t);
    const d = catalog[t];
    $("chooseSwap").textContent = d.name + " ⌄";
    const select = $("swapRadar");
    select.replaceChildren(
      ...d.scans.map((scan, i) => new Option(scan.label, i)),
    );
    if (!d.scans.length) select.add(new Option("无雷达", 0));
    select.value = replacement.mode;
    select.disabled = d.scans.length < 2;
    compareAll();
  }
  function compareAll() {
    const id = watched[0];
    const rows = AirBattle.wholeMatch(db, id, replacement);
    const f = get(id);
    const limit = AirBattle.peakSpeed(
      replacement.t,
      f.segments,
      f.airborne,
      f.death,
    );
    $("swapSpeed").replaceChildren(
      speedNote(limit, (t) => {
        $("squad").close();
        auto = false;
        current = t;
        setWatch(id, nearest(id) ?? watched[1]);
        jump(t);
        $("quantity").value = "ias";
      }),
    );
    const seen = (list) => list.filter((r) => r.own.first != null).length;
    const seenBy = (list) => list.filter((r) => r.other.first != null).length;
    $("summaryAll").textContent =
      "扫中对手 " +
      seen(base) +
      " → " +
      seen(rows) +
      " 架　被扫中 " +
      seenBy(base) +
      " → " +
      seenBy(rows) +
      " 架";
    const first = (r) =>
      min(r.own.first ?? Infinity, r.other.first ?? Infinity);
    $("squadRows").scrollTop = 0;
    const items = rows
      .map((row, i) => ({ ...row, original: base[i] }))
      .sort((a, b) => first(a) - first(b) || a.near - b.near);
    $("squadRows").replaceChildren(
      ...items.map((row) => {
        const f = row.enemy;
        const t = Number.isFinite(first(row)) ? first(row) : row.closest;
        const clip = t == null ? null : windowFor(get(id), f, t);
        const b = button(
          "",
          () => {
            $("squad").close();
            auto = false;
            current = t;
            setWatch(id, f.id);
            if (!clip) {
              jump(t);
              return;
            }
            settings = [{ ...replacement }, sourceChoice(f.id)];
            clip.phaseFrom = db.start;
            clip.title = "整场片段";
            which = library.length;
            recalculate(clip);
            chooseRun(which, t - clip.start);
            switchMode("match");
          },
          "squad-row",
        );
        b.disabled = t == null;
        b.title =
          (clip ? "" : "共同航迹不足 5 秒，查看原局。") +
          "同场航迹 " +
          row.span.toFixed(1) +
          " s　换机后扫中 " +
          row.own.looks +
          " 次，对手回扫 " +
          row.other.looks +
          " 次";
        b.append(node("span", label(f.id)));
        for (const r of [row.original.own, row.own, row.other]) {
          const tick = node("span", r.first == null ? "—" : clock(r.first));
          if (r.first != null) tick.title = precise(r.first);
          b.append(tick);
        }
        return b;
      }),
    );
  }
  function openSwap() {
    play(false);
    const id = watched[0];
    $("squadHeading").textContent = get(id).tag + " · 整场换机";
    $("original").textContent = short(get(id).t);
    base = AirBattle.wholeMatch(db, id, sourceChoice(id));
    const challenger = catalog.findIndex((d) => d.code === "f_35a");
    const t = replacement?.t ?? challenger;
    configureSwap(
      t === get(id).t
        ? challenger === t
          ? get(db.owner ?? watched[1]).t
          : challenger
        : t,
    );
    $("squad").showModal();
  }
  function setKits() {
    $("pairSettings").replaceChildren(
      ...settings.map((item, i) => {
        const d = catalog[item.t];
        const panel = node("div", null, "pilot");
        panel.style.setProperty("--side", palette[i]);
        const name = node("div", null, "id-line");
        name.append(
          node("span", i ? "B" : "A"),
          button(d.name, () => openPicker(i), "chooseAir"),
        );
        const kit = node("div", null, "kit");
        const scan = node("select"),
          weapon = node("select");
        scan.setAttribute("aria-label", (i ? "B" : "A") + " 方雷达模式");
        weapon.setAttribute("aria-label", (i ? "B" : "A") + " 方空空弹");
        d.scans.forEach((r, index) => scan.add(new Option(r.label, index)));
        if (!d.scans.length) scan.add(new Option("无雷达", 0));
        scan.value = item.mode;
        scan.disabled = d.scans.length < 2;
        scan.onchange = () => {
          item.mode = Number(scan.value);
          recalculate();
        };
        const choices = alternatives(item.t);
        for (const round of choices)
          weapon.add(new Option(round.name + " / " + round.tag, round.id));
        weapon.add(new Option(choices.length ? "不发射" : "无匹配自导弹", ""));
        weapon.value = item.weapon;
        weapon.disabled = !choices.length;
        weapon.onchange = () => {
          item.weapon = weapon.value;
          recalculate();
        };
        const live = node("div", null, "now-scan");
        live.id = "live" + i;
        kit.append(scan, weapon);
        panel.append(name, kit, live);
        return panel;
      }),
    );
  }
  function openPicker(side) {
    pickerSide = side;
    play(false);
    $("chooseName").textContent =
      side === 2 ? "整场换机" : (side ? "B" : "A") + " 方 · 选择机型";
    $("airQuery").value = "";
    $("filterMode").value = "";
    $("filterRack").hidden = mode !== "learn";
    $("airQuery").placeholder =
      mode === "learn"
        ? "机型、雷达或模式，如 F-14、APG-66、PD HDN"
        : "搜索机型或雷达，如 F-14、歼-35、APG-66";
    $("airPicker").showModal();
    listAircraft();
    $("airQuery").focus();
  }
  function listAircraft() {
    const raw = $("airQuery").value;
    const term = normalize(raw);
    const tokens = raw.split(/\s+/).map(normalize);
    const learning = mode === "learn";
    const wanted = $("filterMode").value;
    const filtered = (learning ? RadarClass.aircraft : available).filter(
      ({ d }) => {
        const modes = learning ? RadarClass.modeNames(d) : [];
        if (wanted && !modes.includes(wanted)) return false;
        const keys = normalize(
          [d.name, d.code, d.radar, d.sensor, ...modes].join(" "),
        );
        return (
          keys.includes(term) || tokens.every((part) => keys.includes(part))
        );
      },
    );
    if (learning)
      $("filterCount").textContent =
        filtered.length +
        " 架 · " +
        new Set(filtered.map((x) => x.d.sensor)).size +
        " 款雷达";
    const content = document.createDocumentFragment();
    for (const { d, t } of filtered) {
      const b = button("", () => {
        $("airPicker").close();
        if (mode === "learn") {
          RadarClass.changePlane(pickerSide, t, wanted);
          return;
        }
        if (pickerSide === 2) {
          configureSwap(t);
          return;
        }
        settings[pickerSide] = defaults(t);
        setKits();
        recalculate();
      });
      const icon = node("canvas");
      const name = node("span", d.name);
      if (learning) name.append(node("em", RadarClass.modeNames(d).join("　")));
      b.append(icon, name, node("small", d.radar || d.code));
      b.dataset.t = t;
      content.append(b);
    }
    if (!filtered.length)
      content.append(node("p", "没有匹配的机型。试试游戏编号或缩短关键词。"));
    $("airOptions").replaceChildren(content);
    $("airOptions").scrollTop = 0;
    drawThumbnails();
  }
  function drawThumbnails() {
    const root = $("airOptions"),
      height = root.clientHeight;
    if (!height) return;
    const step = root.firstElementChild?.offsetHeight || 54;
    for (
      let i = Math.floor(root.scrollTop / step);
      i <
      min(
        root.children.length,
        Math.ceil((root.scrollTop + height) / step) + 1,
      );
      i++
    ) {
      const row = root.children[i],
        c = row.querySelector("canvas");
      if (!c || c.dataset.drawn) continue;
      const model = hangarAircraft(catalog[+row.dataset.t].code);
      if (model) model.draw(c, 0.94, 0.8);
      else c.hidden = true;
      c.dataset.drawn = "y";
    }
  }
  const crossDialog = $("cross");
  let passes,
    studyGeneration = 0,
    study,
    group = "";
  const badges = ["A 两次在先", "B 两次在先", "换边反转", "未分出"];
  function leadText({ side, x, y }) {
    if (side < 0) return x === Infinity ? "均无" : "同时";
    const tag = side ? "B" : "A";
    return Number.isFinite(x) && Number.isFinite(y)
      ? tag + " 早 " + Math.abs(x - y).toFixed(2) + " s"
      : "仅 " + tag;
  }
  function leader(pair, metric) {
    const single = AirBattle.timing(...pair, metric);
    if (!$("crossStable").checked)
      return { side: single.side, text: leadText(single) };
    const { counts } = AirBattle.phaseGrid(pair, metric);
    const side = counts[0] === 64 ? 0 : counts[1] === 64 ? 1 : -1;
    const text =
      side < 0
        ? counts[2] === 64
          ? "无先后"
          : "随起点变化"
        : (side ? "B" : "A") + " 全部在先";
    return { side, text, counts };
  }
  function showPass(clip) {
    if (crossDialog.open) {
      crossDialog.close();
      $("phasePanel").open = $("crossStable").checked;
    }
    auto = false;
    setWatch(clip.a, clip.b);
    current = clip.anchor;
    which = library.length;
    runs[which] = AirBattle.run(db, clip, settings);
    stamp++;
    const metric = $("crossMetric").value;
    const times = runs[which].reports
      .map((r) => (metric === "first" ? r.first : r.shot?.launch))
      .filter((t) => t != null);
    $("resultKey").value = metric;
    chooseRun(
      which,
      times.length ? min(...times) + 0.6 : clip.anchor - clip.start,
    );
    if (innerWidth <= 920) $("theater").scrollIntoView({ block: "nearest" });
  }
  function reviewSwap(clip) {
    const active = clip.title === "换边对照";
    $("reviewSwap").hidden = !active;
    if (!active) return;
    const metric = $("crossMetric").value;
    const [a, b] = clip.shifts ?? [0, 0];
    $("pairOnTracks").textContent =
      "A 沿 " +
      get(clip.a).tag +
      " · B 沿 " +
      get(clip.b).tag +
      "　起点 " +
      a +
      " / " +
      b;
    const reports = AirBattle.run(
      db,
      { ...clip, shifts: null },
      settings,
      true,
    ).reports;
    const { cells, counts } = AirBattle.phaseGrid(reports, metric);
    $("phaseSummary").textContent =
      (metric === "first" ? "首扫" : "首发") +
      " 64 组 · A 先 " +
      counts[0] +
      " · B 先 " +
      counts[1] +
      " · 无先后 " +
      counts[2];
    const grid = $("phaseGrid");
    grid.replaceChildren(node("span", "A / B"));
    for (let i = 0; i < 8; i++) grid.append(node("span", i));
    cells.forEach((cell, k) => {
      const x = Math.floor(k / 8),
        y = k % 8;
      if (!y) grid.append(node("span", x));
      const pick = button(["A", "B"][cell.side] ?? "–", () =>
        showPass({ ...clip, shifts: [x, y] }),
      );
      pick.title = "起点 " + x + " / " + y + " · " + leadText(cell);
      pick.setAttribute("aria-label", pick.title);
      pick.setAttribute("aria-pressed", String(x === a && y === b));
      if (cell.side >= 0) pick.style.setProperty("--pilot", palette[cell.side]);
      grid.append(pick);
    });
  }
  function crossRow({ item, leads, over }) {
    const { clip, when, near, aspect } = item.pass;
    const row = node("div", null, "cross-row");
    const replayButton = button("", () => {
      crossDialog.close();
      auto = false;
      current = when;
      setWatch(clip.a, clip.b);
      switchMode("replay");
    });
    const names = get(clip.a).tag + " / " + get(clip.b).tag;
    replayButton.append(
      node("span", clock(when) + "  " + names),
      node(
        "small",
        aspect + " · " + near.toFixed(2) + " km" + (over ? " · 超速" : ""),
      ),
    );
    replayButton.title = "回看 " + label(clip.a) + " / " + label(clip.b);
    row.append(replayButton);
    leads.forEach(({ side, text, counts }, i) => {
      const c = i ? AirBattle.reverse(clip) : clip;
      const b = button(text, () => showPass(c));
      if (counts)
        b.append(node("small", "A " + counts[0] + " · B " + counts[1]));
      b.title = "A 沿 " + get(c.a).tag + "，B 沿 " + get(c.b).tag;
      b.setAttribute("aria-label", b.title + "，" + text);
      if (side >= 0) b.style.color = palette[side];
      row.append(b);
    });
    return row;
  }
  function presentStudy() {
    const rows = $("crossRows");
    const status = $("crossStatus");
    if (!study || study.rows.length < passes.length) return;
    const shape = $("crossShape").value;
    const id = +$("crossSeat").value;
    const metric = $("crossMetric").value;
    const counts = badges.map(() => 0);
    const show = [];
    let excluded = 0,
      total = 0;
    for (const item of study.rows) {
      const { clip, aspect } = item.pass;
      if ((shape && aspect !== shape) || (id && id !== clip.a && id !== clip.b))
        continue;
      const over = item.results.some((pass) => pass.some((r) => r.ratio > 1));
      if (over && $("crossSafe").checked) {
        excluded++;
        continue;
      }
      const leads = item.results.map((pass) => leader(pass, metric));
      const [a, b] = leads.map((d) => d.side);
      const key = a < 0 || b < 0 ? 3 : a !== b ? 2 : a;
      counts[key]++;
      total++;
      if (group === "" || group === String(key))
        show.push({ item, leads, over });
    }
    $("crossScore").replaceChildren(
      ...badges.map((text, i) => {
        const b = button("", () => {
          group = String(i) === group ? "" : String(i);
          presentStudy();
        });
        b.setAttribute("aria-pressed", String(group === String(i)));
        b.append(node("strong", counts[i]), node("span", text));
        return b;
      }),
    );
    status.textContent =
      "共 " +
      passes.length +
      " 组 · 纳入 " +
      total +
      (excluded ? " · 排除超速 " + excluded : "") +
      (group !== ""
        ? " · " + badges[+group] + " " + show.length + " 组"
        : " · 点数字筛选");
    rows.replaceChildren(...show.map(crossRow));
    if (!show.length)
      rows.append(
        node(
          "p",
          total === 0 && excluded
            ? "这些片段都有超速记录。取消排除可查看超限片段。"
            : "此筛选下没有片段。可切换方向、席位或上方分组。",
        ),
      );
    rows.scrollTop = 0;
  }
  async function runStudy() {
    const generation = ++studyGeneration;
    const key = JSON.stringify(settings);
    const full = $("crossStable").checked;
    if (study?.key !== key || (full && !study.full)) {
      study = {
        key,
        full,
        rows: [],
        steps: AirBattle.crossover(
          db,
          passes,
          settings.map((item) => ({ ...item })),
          full,
        ),
      };
    }
    if (study.rows.length === passes.length) {
      presentStudy();
      return;
    }
    const progress = node("progress");
    progress.max = passes.length;
    $("crossRows").replaceChildren();
    $("crossScore").replaceChildren(progress);
    let start = performance.now();
    for (;;) {
      const { done, value } = study.steps.next();
      if (done) break;
      if (value) study.rows.push(value);
      if (performance.now() - start < 7) continue;
      progress.value = study.rows.length;
      $("crossStatus").textContent =
        (study.full ? "复核扫描起点" : "换边复算") +
        " · " +
        study.rows.length +
        " / " +
        passes.length;
      await (globalThis.scheduler?.postTask?.(() => {}, {
        priority: "background",
      }) ?? new Promise((resolve) => setTimeout(resolve, 0)));
      if (generation !== studyGeneration || !crossDialog.open) return;
      start = performance.now();
    }
    presentStudy();
  }
  function openStudy() {
    play(false);
    if (!passes) {
      passes = AirBattle.encounters(db);
      for (const f of db.flights.values())
        $("crossSeat").add(new Option(label(f.id), f.id));
    }
    $("crossKits").append($("pairSettings"));
    crossDialog.showModal();
    runStudy();
  }
  function recalculate(extra = runs[library.length]?.clip) {
    animating = false;
    const clips = extra ? [...library, extra] : library;
    runs = clips.map((clip) => AirBattle.run(db, clip, settings));
    stamp++;
    chooseRun(min(which, runs.length - 1));
    if (crossDialog.open) runStudy();
  }
  function resultText(report) {
    const { first, shot, exposure, last } = report;
    switch ($("resultKey").value) {
      case "limit":
        return report.limit ? (report.limit.ratio * 100).toFixed(1) + "%" : "—";
      case "first":
        return first == null ? "未扫中" : first.toFixed(2) + " s";
      case "exposure":
        return exposure == null ? "无雷达" : exposure + " / 8";
      case "result":
        return shot?.launch == null
          ? "未发射"
          : shot.proximity != null
            ? "近炸候选"
            : last.includes("交会结束")
              ? "已错过"
              : last.includes("时间轴")
                ? "片段结束"
                : last;
      default:
        return shot?.launch == null ? "未发射" : shot.launch.toFixed(2) + " s";
    }
  }
  function makeCases() {
    const head = node("div", null, "case-head");
    head.append(node("span", "同轨比较"));
    settings.forEach(({ t }, i) => {
      const name = node("span", (i ? "B " : "A ") + short(t));
      name.style.color = palette[i];
      head.append(name);
    });
    const rows = runs.map(({ clip, reports }, idx) => {
      const b = button(
        "",
        () => {
          chooseRun(idx);
          if (innerWidth <= 920)
            $("theater").scrollIntoView({ block: "nearest" });
        },
        which === idx ? "active" : "",
      );
      b.append(node("span", clip.title));
      for (const [i, report] of reports.entries()) {
        const value = node("span", resultText(report));
        value.style.color = palette[i];
        b.append(value);
      }
      return b;
    });
    $("caseTable").replaceChildren(head, ...rows);
  }
  function chooseRun(idx, t) {
    which = idx;
    const { pair, clip, duration, reports } = runs[idx];
    const launches = reports
      .map((r) => r.shot?.launch)
      .filter((v) => v != null);
    elapsed = clamp(
      t ?? (launches.length ? min(...launches) + 0.6 : 0),
      0,
      duration,
    );
    updateLegend(pair);
    makeCases();
    const event = db.events.find(
      (e) =>
        ((e.source === clip.a && e.target === clip.b) ||
          (e.source === clip.b && e.target === clip.a)) &&
        e.t >= clip.start &&
        e.t <= clip.end + 0.0001,
    );
    const reference = button("", () => {
      auto = false;
      setWatch(clip.a, clip.b);
      current = clip.start + elapsed;
      show("replay");
    });
    const line =
      clock(clip.start) +
      "–" +
      clock(clip.end) +
      "  " +
      short(get(clip.a).t) +
      " / " +
      short(get(clip.b).t);
    reference.append(node("span", "↖ 原局  " + line));
    if (event)
      reference.append(
        node("br"),
        node(
          "span",
          "原战报  " +
            get(event.source).tag +
            " → " +
            get(event.target).tag +
            " · " +
            weapon(event.weapon) +
            (event.uncredited ? " · 未计分" : ""),
          "warn",
        ),
      );
    $("currentCase").replaceChildren(reference);
    reviewSwap(clip);
    $("duelReport").replaceChildren(
      ...reports.map((r, i) => {
        const line = node("div");
        line.style.setProperty("--side", palette[i]);
        const tag =
          (i ? "B" : "A") +
          "  " +
          (r.first == null
            ? "未扫中"
            : "首次扫中 " + r.first.toFixed(2) + "s") +
          " · ";
        const fired = r.shot?.launch != null;
        line.append(
          node("span", tag),
          fired ? r.range.toFixed(1) + " km 发射 · " + r.last : r.reason,
        );
        if (!fired && r.exposure > 0 && r.first === null)
          line.append(" · 改变扫描起点后有 " + r.exposure + " 组扫中");
        if (!fired && r.first != null && !r.shot) line.append(" · 未选弹");
        line.append(speedNote(r.limit, (t) => jump(t)));
        return line;
      }),
    );
    simEvents = reports
      .flatMap((r, i) => {
        const events = r.shot?.events.slice() || [];
        if (r.first != null) events.push({ i, t: r.first, label: "扫描通过" });
        return events;
      })
      .sort((a, b) => a.t - b.t);
    $("simFeed").replaceChildren(
      ...simEvents.map((e) => {
        const row = button("", () => jump(e.t));
        const text = node("span", (e.i ? "B" : "A") + "  " + e.label);
        text.style.color = palette[e.i];
        row.append(node("time", e.t.toFixed(2) + "s"), text);
        return row;
      }),
    );
    play(false);
  }
  function paintRun() {
    const { clip, pair, reports, duration } = runs[which];
    const planes = pair.map((p, i) => ({
      id: i,
      tag: i ? "B" : "A",
      team: i,
      u: at(p, elapsed),
      past: (age) => (age <= elapsed ? at(p, elapsed - age) : null),
    }));
    const shots = [];
    reports.forEach((report, i) => {
      const pos = AirBattle.inspect(report, elapsed);
      const p = planes[i].u,
        target = planes[1 - i].u;
      const model = sample(p, target, "client", elapsed, AirBattle.terrain);
      const event = report.shot?.events.findLast((e) => e.t <= elapsed);
      const frame = pos && report.shot.frames[pos.index];
      const status = frame
        ? [frame.channel, frame.sensor].filter(Boolean).join(" / ")
        : (event?.label ?? (radar(p) ? "雷达搜索" : "无雷达"));
      const scan = model.state === "等待" ? "波束扫掠" : model.state;
      const effects = [
        model.path?.echo ? "多径" : "",
        model.window?.main || model.window?.zero ? "凹口" : "",
      ].filter(Boolean);
      const text = [scan, ...effects, status].join(" · ");
      const info = $("live" + i);
      if (info.textContent !== text) info.textContent = text;
      info.title =
        "方位 " +
        model.bearing.toFixed(1) +
        "° / 俯仰 " +
        model.elevation.toFixed(1) +
        "° / 等效距离 " +
        model.reach.toFixed(1) +
        " km";
      if (pos) {
        const points = report.shot.frames
          .slice(max(0, pos.index - 40), pos.index + 1)
          .map(({ p }) => ({ x: p[0] / 1000, y: p[1] / 1000, z: p[2] / 1000 }));
        shots.push({ pos, team: i, points });
      }
    });
    Theater.render({
      planes,
      focus: [0, 1],
      shots,
      key: "v" + which,
      sweepTime: beams ? elapsed : null,
    });
    $("sweeps").classList.toggle("on", beams);
    $("sector").textContent = "WHAT IF  /  实战航迹 · 模拟交战";
    $("chapter").textContent = clip.title + "  /  " + elapsed.toFixed(1) + " s";
    const m = movement(planes[0].u, planes[1].u);
    $("available").textContent =
      "原局 " + clock(clip.start + elapsed) + "  /  同轨换机 · 模型放大";
    const latest = simEvents.findLast(
      (e) => e.t <= elapsed && elapsed - e.t < 2,
    );
    $("maneuver").textContent = latest
      ? (latest.i ? "B" : "A") + "  " + latest.label + "　·　模拟"
      : m.range.toFixed(1) +
        " km　闭合 " +
        signed(m.closing) +
        " m/s　高差 " +
        signed(m.height) +
        " m";
    mark($("simFeed"), simEvents, elapsed);
    Theater.chart({
      key: "m" + which + "/" + stamp,
      start: 0,
      end: duration,
      now: elapsed,
      series: pair.map((p) => ({ team: p.team, at: (t) => at(p, t) })),
      markers: simEvents
        .filter((e) => /发射 ·|脱锁|近炸候选/.test(e.label))
        .map((e) => ({ t: e.t, color: palette[e.i] })),
    });
  }
  function intoSandbox() {
    const { pair, duration } = runs[which];
    if (!lastView)
      lastView = {
        scene: snapshotScene(),
        time,
        preset: $("preset").selectedIndex,
        rot,
        tilt,
        zoom,
      };
    $("resumeScene").hidden = false;
    loadScene({
      version: 1,
      horizon: duration,
      units: pair.map(({ t, ...u }) => ({ ...u, code: catalog[t].code })),
      options: {
        terrain: "0",
        clutter: "0",
        jam: "0",
        start: "0",
        duration: "0",
        method: "client",
      },
      surface: true,
      engagement: {
        fireTime: "0",
        flightPath: "auto",
        cutType: "none",
        cutAge: "0",
        cutLength: "0",
      },
    });
    localSandbox = !!db.local;
    show("sandbox");
    if (combatKit && pair.some((p) => p.weapon)) executeShots();
    playing = false;
    time = elapsed;
    dirty = true;
    $("sceneNote").textContent =
      "来自当前复盘的双机航迹。编辑航点可改变机动，时长外沿末段航向外推。";
  }
  function importMissiles() {
    if (!combatKit || query.get("pair") !== "aam") return false;
    const rounds = combatKit.rounds.concat(combatKit.manual);
    const kit = [0, 1].map((i) => {
      const round = rounds.find((r) => r.id === query.get("weapon" + i));
      if (!round) return null;
      const plane = query.get("plane" + i);
      const compatible = (d) =>
        round.aircraft.includes(d.code) && (!plane || d.code === plane);
      const air = available.find(
        ({ d }) =>
          compatible(d) &&
          (round.kind === "ir" || d.scans.some((m) => m.track)),
      );
      const t = air?.t ?? catalog.findIndex(compatible);
      if (t < 0) return null;
      return {
        ...defaults(t),
        weapon: round.id,
        sandbox: !air || !round.seeker,
      };
    });
    if (kit.includes(null)) return false;
    if (kit.some((k) => k.sandbox)) {
      for (const [i, k] of kit.entries())
        Object.assign(units[i], { t: k.t, mode: k.mode, weapon: k.weapon });
      shotPair = null;
      sync();
      show("sandbox");
      $("shotHint").textContent =
        "已带入所选挂载。非自导弹或不适合本局航迹的载机在沙盘中对照。";
      return true;
    }
    settings = kit;
    return false;
  }
  function restore() {
    const metric = query.get("metric");
    if ([...$("quantity").options].some((o) => o.value === metric))
      $("quantity").value = metric;
    const ids = (query.get("ids") || "").split(",").map(Number);
    if (ids.length === 2 && ids.every((id) => get(id)) && ids[0] !== ids[1]) {
      auto = false;
      setWatch(...ids);
    }
    if (query.has("t") && Number.isFinite(+query.get("t")))
      current = clamp(+query.get("t"), db.start, db.end);
    settings = [139, 131].map((id, i) => {
      const k =
        available.find(({ d }) => d.code === query.get("plane" + i))?.t ??
        get(id).t;
      const item = defaults(k, query.get("weapon" + i));
      if (query.get("weapon" + i) === "") item.weapon = "";
      if (query.has("mode" + i) && catalog[k].scans[+query.get("mode" + i)])
        item.mode = +query.get("mode" + i);
      return item;
    });
  }

  let localSandbox = false,
    radarChanges = [],
    sampleReplay;
  const getDemo = () =>
    Promise.all([
      window.localDenmark ??
        fetch("./radar-denmark.json").then((r) => r.json()),
      combatReady,
    ])
      .then(([data]) => (sampleReplay = data))
      .catch(() => null);
  let demo = getDemo();
  const inMission = () => mode === "replay" || mode === "match";
  function adopt(data) {
    const next = data ? AirBattle.unpack(data) : null;
    const local = !!data?.local;
    const index = local ? AirBattle.localChapters(next) : null;
    if (localSandbox) $("resumeScene").click();
    if (db?.local || local) RadarClass.clear();
    studyGeneration++;
    summaries = passes = study = base = replacement = undefined;
    group = "";
    runs = [];
    watched = [];
    radarChanges = [];
    feed = [];
    simEvents = [];
    stamp++;
    $("airQuery").value = "";
    $("flightQuery").value = "";
    $("eventScope").value = "all";
    $("crossSeat").replaceChildren(new Option("全部席位", ""));
    $("crossShape").value = "";
    $("crossScore").replaceChildren();
    for (const id of [
      "crossStatus",
      "crossRows",
      "flightList",
      "squadRows",
      "caseTable",
      "simFeed",
      "duelReport",
      "currentCase",
      "phaseGrid",
      "pairSettings",
      "loadout",
      "contacts",
      "radarMoments",
      "swapSpeed",
      "summaryAll",
      "squadHeading",
      "original",
      "chooseSwap",
      "swapRadar",
      "airOptions",
      "pairOnTracks",
      "phaseSummary",
      "watchers",
      "chapters",
      "combatFeed",
      "sector",
      "chapter",
      "legendAir",
      "radarLinkTitle",
      "recordedPair",
      "mySource",
      "myFlight",
      "localStatus",
      "flightStats",
      "matchDate",
      "sideCount",
      "rosterTitle",
      "available",
      "maneuver",
      "playhead",
      "currentMetric",
      "pressure",
      "ruler",
    ])
      $(id).replaceChildren();
    $("clearReplay").hidden = !local;
    updateMissileLink();
    $("replayOpen").textContent = local ? "更换回放" : "导入回放";
    db = next;
    library = index?.library ?? AirBattle.library;
    chapters = index?.chapters ?? denmarkChapters;
    cuts = index?.cuts ?? denmarkCuts;
    which = local ? Math.max(0, chapters.indexOf(index.initial)) : 1;
    current = local ? index.initial[0] : 234;
    auto = true;
    if (!data) {
      settings = null;
      $("profileChart").width = $("airspace").width = 0;
      return;
    }
    const players = [...db.flights.values()];
    const left = players.filter((f) => !f.team).length;
    const count = players.length;
    $("sideCount").textContent = left + " vs " + (count - left);
    $("matchName").textContent = local
      ? data.split
        ? "服务器分片"
        : "本机回放"
      : "丹麦空历";
    $("matchDate").textContent = local ? "WRPL " + data.layout : "2025.05";
    $("roster").textContent = count + " 架战况";
    $("rosterTitle").textContent =
      (local ? "本局" : "丹麦") + " · " + count + " 架战况";
    $("copyMoment").hidden = local;
    $("crossShare").hidden = local;
    $("localStatus").hidden = !local;
    $("mySource").hidden = !local;
    $("eventScope").querySelector('[value="owner"]').hidden =
      local && !db.owner;
    $("eventScope").querySelector('[value="owner"]').textContent = local
      ? "录制者"
      : "录制者与发射";
    $("eventScope").querySelector('[value="trigger"]').hidden = local;
    $("labModes").querySelector('[data-tab="match"]').disabled =
      !library.length;
    $("replayCross").disabled = !library.length;
    for (const el of document.querySelectorAll(".demo-notes"))
      el.hidden = local;
    $("mySource").textContent = local
      ? "本机解析 WRPL " +
        data.layout +
        "，已读取 " +
        data.decoded +
        " / " +
        data.frameCount +
        " 个飞行同步包。只显示有连续记录的席位。扫描接触、指定目标和跟踪是不同记录，缺包时不补写。没有记录的操作不会从示例战局移入。"
      : "";
    $("localStatus").textContent = local
      ? "仅本机 · " +
        data.samples.toLocaleString("zh-CN") +
        " 条状态 · " +
        data.events.length +
        " 条损失" +
        (db.owner ? " · 我方 " + get(db.owner).tag : "") +
        (players.some((f) => catalog[f.t].unknown)
          ? "。未匹配机型仅有航迹，请换成已收录机型对照。"
          : "") +
        (data.decoded !== data.frameCount ? "。部分同步包无法读取。" : "")
      : "";
    setupReplay();
    if (local) {
      const [, , , a, b] = index.initial;
      setWatch(a, b);
      settings = [a, b].map(sourceChoice);
    } else {
      restore();
      if (auto) setWatch(139, 121);
    }
    $("myFlight").hidden = !local || !db.owner;
    $("myFlight").textContent =
      local && db.owner ? "跟随 " + get(db.owner).tag : "";
    Theater.reset();
  }
  function traceRadar() {
    radarChanges = [];
    const list = $("radarMoments");
    list.replaceChildren();
    list.hidden = true;
    const [a, b] = watched.map(get);
    radarChanges = RadarClass.records(a, b, db.start, db.end);
    if (!radarChanges.length) return;
    list.hidden = false;
    const menu = node("select");
    menu.setAttribute("aria-label", "跳到雷达记录变化");
    menu.append(new Option("雷达变化 · " + radarChanges.length + " 次", ""));
    for (const e of radarChanges)
      menu.append(new Option(clock(e.t) + " · " + e.title, e.t));
    menu.onchange = () => {
      if (menu.value !== "") {
        auto = false;
        jump(+menu.value);
      }
    };
    const move = (dir) => {
      const event =
        dir > 0
          ? (radarChanges.find((e) => e.t > current + 0.001) ?? radarChanges[0])
          : (radarChanges.findLast((e) => e.t < current - 0.001) ??
            radarChanges.at(-1));
      auto = false;
      jump(event.t);
      menu.value = event.t;
    };
    list.append(
      menu,
      button("上次", () => move(-1)),
      button("下次", () => move(1)),
    );
  }
  function watchLesson() {
    const [a, b] = watched.map(get);
    const left = segmentAt(a, current),
      right = segmentAt(b, current);
    if (!left || !right) return;
    const start = max(left.start, right.start, current - 60);
    const end = min(left.end, right.end, current + 60, a.death, b.death);
    RadarClass.attach({ a, b, start, end, t: current });
    show("learn");
  }

  async function show(tab) {
    const initial = !db;
    if (mode === "match" || mode === "replay") rates[mode] = $("rate").value;
    if (tab in rates) $("rate").value = rates[tab];
    ending = false;
    mode = tab;
    animating = false;
    stopAt = null;
    playing = false;
    dirty = true;
    Theater.reset();
    document.body.dataset.mode = tab;
    for (const b of $("labModes").children)
      b.setAttribute("aria-pressed", String(b.dataset.tab === tab));
    $("sandbox").hidden = tab !== "sandbox";
    $("mission").hidden = !inMission() || !db;
    $("brief").hidden = !inMission() || !!db;
    RadarClass.visible(tab === "learn");
    if (innerWidth <= 920) window.scrollTo(0, 0);
    if (!inMission()) return;
    if (!db) {
      try {
        const data = await demo;
        if (mode !== tab || db) return;
        if (!data) throw Error("内置回放暂不可用");
        adopt(data);
        if (tab === "match" && importMissiles()) return;
        $("mission").hidden = false;
        $("brief").hidden = true;
      } catch (error) {
        if (db?.local) return;
        db = null;
        if (mode !== tab) return;
        $("brief").replaceChildren(
          "丹麦回放加载失败，可进入自由沙盘。 ",
          button("重试", () => {
            demo = getDemo();
            show(tab);
          }),
        );
        console.error(error);
        return;
      }
    }
    $("replayRail").hidden = !replay();
    $("matchRail").hidden = replay();
    $("sweeps").hidden = replay();
    $("director").hidden = !replay();
    $("wide").hidden = !replay();
    $("mission").querySelector(".flight-rail").scrollTop = 0;
    $("scrub").min = start();
    $("scrub").max = replay() ? db.end : 1200;
    if (replay()) {
      seek(current);
      updateLegend(watched.map(get));
    } else {
      if (!runs.length) {
        const anchor = db.local ? null : query.get("clip");
        const extra = watched.length
          ? windowFor(...watched.map(get), current)
          : null;
        const idx = Number(anchor);
        if (
          anchor != null &&
          Number.isInteger(idx) &&
          idx >= 0 &&
          idx < library.length
        )
          which = idx;
        else if (anchor === "custom" && extra) {
          which = library.length;
          if (query.get("aligned") === "1") {
            extra.phaseFrom = db.start;
            if (query.get("batch") === "1") extra.title = "整场片段";
            if (query.get("batch") === "swap") {
              extra.title = "换边对照";
              const shift = query.get("shift");
              if (/^[0-7]{2}$/.test(shift))
                extra.shifts = [...shift].map(Number);
              $("crossMetric").value =
                query.get("by") === "first" ? "first" : "launch";
              $("resultKey").value = $("crossMetric").value;
              $("phasePanel").open = query.get("matrix") === "1";
            }
          }
        }
        recalculate(which === library.length ? extra : null);
        if (initial && Number.isFinite(+query.get("at")) && query.has("at"))
          chooseRun(which, +query.get("at"));
      }
      setKits();
      updateLegend(runs[which].pair);
      $("scrub").max = end();
      if (initial && query.get("cross") === "1") {
        $("crossStable").checked = query.get("verify") === "1";
        openStudy();
        for (const [key, id] of Object.entries({
          by: "crossMetric",
          aspect: "crossShape",
          seat: "crossSeat",
        })) {
          if ([...$(id).options].some((o) => o.value === query.get(key)))
            $(id).value = query.get(key);
        }
        $("crossSafe").checked = query.get("unsafe") !== "1";
        if (["0", "1", "2", "3"].includes(query.get("group")))
          group = query.get("group");
      }
    }
    refresh();
  }
  function switchMode(tab) {
    if (mode === tab) return;
    show(tab);
  }
  async function share() {
    if (db?.local) return;
    const url = new URL(location.href);
    url.hash = "";
    const params = new URLSearchParams({ view: mode, t: current.toFixed(3) });
    if (!auto || !replay()) params.set("ids", watched.join(","));
    if (!replay()) {
      params.set("clip", which === library.length ? "custom" : which);
      if (which === library.length) {
        const clip = runs[which].clip;
        if (clip.phaseFrom != null) params.set("aligned", "1");
        if (clip.title === "整场片段") params.set("batch", "1");
        if (clip.title === "换边对照") {
          params.set("batch", "swap");
          params.set("by", $("crossMetric").value);
          if (clip.shifts) params.set("shift", clip.shifts.join(""));
          if ($("phasePanel").open) params.set("matrix", "1");
        }
        params.set("ids", [clip.a, clip.b].join(","));
        params.set("t", String(clip.anchor));
      }
      params.set("at", elapsed.toFixed(3));
      settings.forEach((s, i) => {
        params.set("plane" + i, catalog[s.t].code);
        params.set("weapon" + i, s.weapon);
        params.set("mode" + i, s.mode);
      });
    }
    if (crossDialog.open) {
      params.set("cross", "1");
      params.set("by", $("crossMetric").value);
      if ($("crossShape").value) params.set("aspect", $("crossShape").value);
      if ($("crossSeat").value) params.set("seat", $("crossSeat").value);
      if (!$("crossSafe").checked) params.set("unsafe", "1");
      if ($("crossStable").checked) params.set("verify", "1");
      if (group !== "") params.set("group", group);
    }
    params.set("metric", $("quantity").value);
    url.search = params;
    const target = crossDialog.open ? $("crossShare") : $("copyMoment");
    const normal = crossDialog.open ? "分享对照" : "分享时刻";
    try {
      await navigator.clipboard.writeText(url.href);
      target.textContent = "已复制";
      setTimeout(() => (target.textContent = normal), 1700);
    } catch {
      window.prompt("复制当前时刻链接", url.href);
    }
  }
  for (const b of $("labModes").children)
    b.onclick = () => switchMode(b.dataset.tab);
  $("sweeps").onclick = () => {
    beams = !beams;
    refresh();
  };
  $("director").onclick = () => {
    auto = !auto;
    seek(current);
  };
  $("roster").onclick = () => {
    play(false);
    $("flightQuery").value = "";
    $("flights").showModal();
    listFlights();
    $("flightQuery").focus();
  };
  $("flightQuery").oninput = listFlights;
  $("flightMoment").onchange = listFlights;
  $("closeFlights").onclick = () => $("flights").close();
  $("traffic").ontoggle = refresh;
  $("nearest").onclick = () => selectPlane(watched[0]);
  $("eventScope").onchange = () => {
    makeFeed();
    refresh();
  };
  $("compareAll").onclick = openSwap;
  $("closeSquad").onclick = () => $("squad").close();
  $("chooseSwap").onclick = () => openPicker(2);
  $("swapRadar").onchange = () => {
    replacement.mode = Number($("swapRadar").value);
    compareAll();
  };
  function matchWatched(cross) {
    const clip = windowFor(...watched.map(get), current);
    if (!clip && !cross) return;
    if (clip) clip.phaseFrom = db.start;
    settings = watched.map((id, i) => {
      const event = db.events.find(
        (e) => e.source === id && e.target === watched[1 - i],
      );
      return defaults(get(id).t, event?.weapon);
    });
    which = clip ? library.length : min(1, library.length - 1);
    recalculate(clip);
    if (clip) chooseRun(which, current - clip.start);
    switchMode("match");
    if (cross) openStudy();
  }
  $("branch").onclick = () => matchWatched(false);
  $("replayCross").onclick = () => matchWatched(true);
  $("openCross").onclick = openStudy;
  $("closeCross").onclick = () => crossDialog.close();
  $("crossShare").onclick = share;
  crossDialog.onclose = () => {
    if (crossDialog.open) return;
    studyGeneration++;
    $("matchKits").append($("pairSettings"));
    if (mode === "match") reviewSwap(runs[which].clip);
  };
  for (const id of [
    "crossMetric",
    "crossSeat",
    "crossShape",
    "crossSafe",
    "crossStable",
  ])
    $(id).onchange = () => {
      group = "";
      if (id === "crossStable") runStudy();
      else presentStudy();
    };
  $("reversePair").onclick = () => {
    settings.reverse();
    setKits();
    recalculate();
  };
  $("flipTracks").onclick = () => showPass(AirBattle.reverse(runs[which].clip));
  $("resultKey").onchange = () => {
    const metric = $("resultKey").value;
    if (["launch", "first"].includes(metric)) {
      $("crossMetric").value = metric;
      reviewSwap(runs[which].clip);
    }
    makeCases();
  };
  $("airOptions").onscroll = drawThumbnails;
  $("airQuery").oninput = listAircraft;
  $("filterMode").onchange = listAircraft;
  $("closePicker").onclick = () => $("airPicker").close();
  $("importPair").onclick = intoSandbox;
  $("resumeScene").onclick = () => {
    if (!lastView) return;
    loadScene(lastView.scene);
    $("preset").selectedIndex = lastView.preset;
    time = lastView.time;
    rot = lastView.rot;
    tilt = lastView.tilt;
    zoom = lastView.zoom;
    lastView = null;
    localSandbox = false;
    $("resumeScene").hidden = true;
    $("sceneNote").textContent = "已恢复导入前的沙盘和播放位置。";
    dirty = true;
  };
  $("roll").onclick = () => play(!animating);
  $("restart").onclick = () => jump(start(), true);
  $("backFive").onclick = () => jump(second() - 5);
  $("nextFive").onclick = () => jump(second() + 5);
  $("scrub").oninput = (e) => jump(+e.target.value);
  $("quantity").onchange = refresh;
  $("copyMoment").onclick = share;
  document.addEventListener("keydown", (e) => {
    if (
      !db ||
      !inMission() ||
      e.target.closest("button,select,dialog,input") ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    if (e.key === " ") {
      e.preventDefault();
      play(!animating);
    }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      jump(
        second() + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 0.25 : 5),
      );
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) play(false);
  });
  $("myFlight").onclick = () => {
    const seat = get(db.owner);
    const chapter = chapters.find((c) => c[3] === seat.id);
    const t = chapter?.[0] ?? seat.segments[0].start;
    current = t;
    auto = false;
    setWatch(
      seat.id,
      nearest(seat.id) ??
        [...db.flights.values()].find((f) => f.team !== seat.team).id,
    );
    jump(t);
  };
  $("learnMoment").onclick = watchLesson;
  RadarClass.init(
    query,
    ({ a, b, t }) => {
      auto = false;
      current = t;
      setWatch(a.id, b.id);
      show("replay");
    },
    openPicker,
  );
  connectWarReplay(
    (data) => {
      adopt(data);
      show("replay");
    },
    () => {
      adopt(sampleReplay);
      show(sampleReplay ? "replay" : "learn");
    },
    () => {
      play(false);
      playing = false;
      RadarClass.pause();
    },
  );
  Theater.connect(refresh, selectPlane);
  if (location.protocol === "file:") document.body.classList.add("offline");
  show(
    ["sandbox", "match", "learn"].includes(query.get("view"))
      ? query.get("view")
      : "replay",
  );
  if (query.get("import") === "1") $("replayOpen").click();
})();
