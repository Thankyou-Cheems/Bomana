// Runs inside the local worker. Only aircraft IDs, anonymous seats and timed
// flight observations cross back to the page. Chat packets are never decoded.
async function parseWarReplay(files, progress) {
  const MB = 1024 * 1024;
  const fail = (message) => {
    throw new Error(message);
  };
  const bad = () =>
    fail("回放不完整或布局不受支持。请在战斗结束后重新选取原始 .wrpl 文件。");
  const data = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const word = (b, i) => b[i] | (b[i + 1] << 8);
  const uint = (b, i) => (word(b, i) | (word(b, i + 2) << 16)) >>> 0;
  const decoder = new TextDecoder();
  const codeOf = (text) => (/^[\w-]{1,80}$/.test(text) ? text : "");
  if (
    !files.length ||
    files.length > 128 ||
    files.reduce((sum, f) => sum + f.size, 0) > 128 * MB
  )
    fail("每次请选择同一场回放，文件总计不超过 128 MB。");
  const parts = [];
  for (const file of files) {
    const h = new Uint8Array(await file.slice(0, 1234).arrayBuffer());
    if (h.length < 1226 || uint(h, 0) !== 0x1000ace5)
      fail("需要原始 .wrpl 文件。服务器回放请先解压，再一起选中分片。");
    const layout = uint(h, 4);
    const part = word(h, 740),
      split = word(h, 742) > 0;
    const match = [layout, uint(h, 732), uint(h, 736), split].join("/");
    if (parts.length && (parts[0].match !== match || !split))
      fail("选中了不同场次。每次只打开一份客户端回放，或同一场的全部分片。");
    parts.push({
      file,
      layout,
      match,
      part,
      split,
      settings: uint(h, 748),
      end: uint(h, 684) || file.size,
    });
  }
  const { layout, split } = parts[0];
  if (layout < 101286)
    fail("这份回放早于支持的布局。请尝试新版空战客户端回放。");
  parts.sort((a, b) => a.part - b.part);
  const chain = split ? parts.filter((p) => p.part % 2) : parts;
  if (split && (!chain.length || chain.some((p, i) => p.part !== i * 2 + 1)))
    fail("分片不连续。请一起选择从 0000.wrpl 开始的整场文件。");
  let expanded = 0;
  // Each WRPL stream has one Zstandard frame. Check its window before
  // allocating it, including frames that declare a total content size.
  function checkFrame(bytes) {
    const flags = bytes[4],
      single = !!(flags & 32),
      size = flags >>> 6;
    if (bytes.length < 8 || (!single && bytes[5] > 128)) bad();
    const dict = [0, 1, 2, 4][flags & 3];
    let pos = (single ? 5 : 6) + dict;
    const count = size ? 1 << size : Number(single);
    let total = size === 1 ? 256 : 0;
    for (let n = 0; n < count; n++) total += bytes[pos++] * 2 ** (8 * n);
    if (total > 256 * MB - expanded || (single && total > 64 * MB))
      fail("该回放需要的解压空间过大，请选择较短的空战。");
    let last = false;
    while (!last) {
      if (pos + 3 > bytes.length) bad();
      const header = uint(bytes, pos) & 0xffffff,
        kind = (header >> 1) & 3;
      last = !!(header & 1);
      pos += 3 + (kind === 1 ? 1 : header >>> 3);
    }
    if (pos + (flags & 4) !== bytes.length) bad();
  }
  async function unpack(bytes, zstd) {
    const chunks = [];
    let length = 0;
    function write(block) {
      length += block.length;
      expanded += block.length;
      if (expanded > 256 * MB)
        fail("回放展开后超过 256 MB，请选择较短的空战记录。");
      chunks.push(block);
    }
    if (zstd) {
      checkFrame(bytes);
      loadReplayZstd();
      new self.fzstd.Decompress(write).push(bytes, true);
    } else {
      const reader = new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream("deflate"))
        .getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        write(value);
      }
    }
    const body = new Uint8Array(length);
    let i = 0;
    for (const chunk of chunks) {
      body.set(chunk, i);
      i += chunk.length;
    }
    return body;
  }

  function scoreboard(buf) {
    if (buf[0] !== 1) bad();
    let pos = 1;
    function read() {
      let n = 0;
      for (let shift = 0; shift < 35; shift += 7) {
        if (pos >= buf.length) bad();
        const byte = buf[pos++];
        n += (byte & 127) * 2 ** shift;
        if (byte < 128) return n;
      }
      bad();
    }
    const count = read(),
      length = read();
    if (count > 50000 || length > 2 * MB || pos + length > buf.length) bad();
    const names = decoder
      .decode(buf.subarray(pos, pos + length))
      .split("\0", count);
    pos += length;
    const nodes = read(),
      fields = read(),
      pool = read(),
      start = pos,
      base = start + pool;
    if (nodes > 50000 || fields > 200000 || base + fields * 8 > buf.length)
      bad();
    pos = base + fields * 8;
    let index = 0;
    const list = [];
    for (let i = 0; i < nodes; i++) {
      const key = names[read() - 1],
        n = read(),
        size = read(),
        at = size ? read() : 0;
      if (index + n > fields || (size && (at <= i || at + size > nodes))) bad();
      const row = { key, at, size, crafts: [] };
      for (let j = 0; j < n; j++) {
        const entry = base + 8 * index++;
        const type = uint(buf, entry);
        const prop = names[type & 0xffffff];
        if (
          key !== "crafts" &&
          !["team", "kills", "userId", "authorUserId", "id"].includes(prop)
        )
          continue;
        let v = uint(buf, entry + 4);
        if (type >>> 24 === 1) {
          let a = start + v,
            b = a;
          while (b < base && b - a <= 96 && buf[b]) b++;
          if (b >= base || b - a > 96) continue;
          v = decoder.decode(buf.subarray(a, b));
        }
        if (key === "crafts") {
          if (typeof v === "string" && codeOf(v)) row.crafts.push(v);
        } else row[prop] = v;
      }
      list.push(row);
    }
    const children = (r, key) =>
      r
        ? list.slice(r.at, r.at + r.size).filter((c) => !key || c.key === key)
        : [];
    const root = list[0],
      roster = children(root, "player");
    const profiles = new Map();
    const info = children(children(root, "uiScriptsData")[0], "playersInfo")[0];
    for (const p of children(info)) {
      const codes = children(p, "crafts")[0]?.crafts || [];
      profiles.set(String(p.id), { team: p.team, codes });
    }
    const seats = new Map();
    for (const [slot, p] of roster.entries()) {
      if (p.team !== 1 && p.team !== 2) continue;
      const profile = profiles.get(String(p.userId));
      if (profile && profile.team !== p.team) bad();
      const codes = profile?.codes || [];
      if (codes.length > 1)
        fail(
          "这场回放包含多载具车组。请选择单机型空战回放，避免把不同载具拼成一条航迹。",
        );
      seats.set(slot, {
        slot,
        team: p.team,
        kills: p.kills || 0,
        code: codes[0] || "",
        author: !!p.userId && p.userId === root.authorUserId,
      });
    }
    if (seats.size < 2 || seats.size > 64) fail("战报里没有可对照的空战双方。");
    return seats;
  }

  function* packets(body) {
    let i = 0,
      ms = 0;
    while (i < body.length) {
      const lead = body[i++];
      let size;
      if (lead & 128) size = lead & 127;
      else if (lead & 112) {
        const n = lead & 64 ? 1 : lead & 32 ? 2 : 3;
        size = lead & ((128 >> n) - 1);
        for (let j = 0; j < n; j++) size = size * 256 + body[i++];
      } else {
        size = uint(body, i);
        i += 4;
      }
      if (!size) continue;
      const kind = word(body, i),
        head = kind & 16 ? 2 : 6;
      if (size < head || i + size > body.length) bad();
      if (head === 6) ms = uint(body, i + 2);
      if (ms > 86400000) bad();
      yield [ms, kind & ~16, body.subarray(i + head, i + size)];
      i += size;
    }
  }
  function credit(ms, p) {
    // The server layout includes one more byte in the table of present fields.
    const off = layout >= 101431 ? 9 : 8;
    const slot = uint(p, off),
      size = p[off + 4],
      end = off + 5 + size;
    if (end + 4 > p.length || size > 80) return;
    const code = codeOf(decoder.decode(p.subarray(off + 5, end)));
    const victim = word(p, end),
      killer = word(p, end + 2);
    if (killer !== 65535 && (!code || slot >= 64)) return;
    let weapon = "";
    if (p[end + 8] === 3 && p.length > end + 12) {
      const raw = p
        .subarray(end + 11, end + 94)
        .map((v, j) => (v << 1) | (p[end + 12 + j] >>> 7));
      if (raw[0] < raw.length)
        weapon = codeOf(decoder.decode(raw.subarray(1, 1 + raw[0])));
    }
    return {
      ms,
      slot,
      code,
      source: killer === 65535 ? null : killer & 2047,
      target: victim === 65535 ? null : victim & 2047,
      weapon,
    };
  }

  const temp = new DataView(new ArrayBuffer(4));
  const invalid = Symbol();
  function dm(x) {
    const n = x * 10,
      k = Math.floor(n);
    return n - k === 0.5 ? k + (k & 1) : Math.round(n);
  }
  function flightPacket(ms, bytes, known) {
    let i = 0;
    function bits(n = 1) {
      const at = i >>> 3,
        shift = i & 7;
      i += n;
      if (i > bytes.length * 8) throw invalid;
      return (
        (((bytes[at] << 8) | bytes[at + 1]) >>> (16 - shift - n)) &
        ((1 << n) - 1)
      );
    }
    function u8() {
      return bits(8);
    }
    function u16() {
      return u8() | (u8() << 8);
    }
    function u32() {
      return (u16() | (u16() << 16)) >>> 0;
    }
    function f32() {
      temp.setUint32(0, u32(), true);
      return temp.getFloat32(0, true);
    }
    function variable() {
      let n = 0;
      for (let s = 0; s <= 28; s += 7) {
        const v = u8();
        n += (v & 127) * 2 ** s;
        if (v < 128) return n;
      }
      throw invalid;
    }
    function limit(n, top) {
      if (n < 0 || n > top) throw invalid;
      return n;
    }
    function count() {
      const v = variable();
      return limit((v >>> 1) ^ -(v & 1), 256);
    }
    function center() {
      return (((u16() << 16) >> 16) * 180) / 32767;
    }
    function sensor() {
      const on = bits(),
        id = u8(),
        kind = id >>> 4;
      let state = null;
      if (kind === 1) {
        if (!bits()) return on ? null : [id & 15, -1];
        const mode = u16();
        i += 48;
        const az = center(),
          el = center();
        if (mode & 32768) i += 8;
        if (bits()) i += 8;
        state = [id & 15, mode & 16383, az, el, []];
      } else if (kind === 2) {
        if (!on) return null;
        i += 241;
      } else if (kind === 4) {
        if (bits()) i += 96;
      } else throw invalid;
      if (bits()) {
        for (let n = bits(6); n > 0; n--) {
          const v = u32();
          if (state && v >>> 16 === 65535) state[4].push(v & 2047);
        }
        i += 6;
      }
      return state;
    }
    function designation() {
      const kind = u8();
      i += 8;
      if (bits()) i += 96;
      const compressed = bits();
      i += compressed ? 144 : 192;
      i += 34;
      if (bits()) i += 8;
      i++;
      const flag = bits();
      i += flag ? 9 : 1;
      const target = bits() ? u32() : 0;
      if (layout >= 101431) i++;
      return kind === 6 && target >>> 16 === 65535 ? target & 2047 : null;
    }
    function position() {
      const x = f32(),
        y = f32(),
        z = f32(),
        a = u32(),
        v = u32();
      if (!(
        Math.abs(x) < 200000 &&
        Math.abs(z) < 200000 &&
        y > -5000 &&
        y < 30000
      ))
        throw invalid;
      i = Math.ceil(i / 8) * 8 + 56;
      return [ms, dm(x), dm(y), dm(z), a, v];
    }
    const rows = [];
    if (known) {
      // Older client streams record only explicit IDs here. Accept a candidate
      // only for a scoreboard slot, then group it by store and engine counts.
      const old = layout === 101286;
      for (let j = 0; j < bytes.length - 30; j++) {
        const lead = (bytes[j] << 16) | (bytes[j + 1] << 8) | bytes[j + 2];
        for (let bit = 0; bit < 8; bit++) {
          const word = lead >>> (7 - bit);
          if (!(word & 65536)) continue;
          const first = (word >>> 8) & 255;
          const uid = first & 128 ? (first & 127) | ((word & 127) << 7) : first;
          if (!known.has(uid)) continue;
          i = j * 8 + (first & 128 ? 17 : 9) + bit;
          if (bits() || bits(2) === 3) continue;
          i++;
          try {
            let n;
            if (old) {
              n = u8();
              if (!n || n > 64) continue;
              i++;
            } else {
              i += 33;
              if (bits()) {
                i += 3;
                const len = bits(4);
                i += len;
              }
              n = count();
            }
            for (let k = 0; k < n; k++) variable();
            const engineAt = Math.ceil((i + 160) / 8) + 7;
            if (!bytes[engineAt] || bytes[engineAt] > 8) continue;
            const row = position(),
              engines = u8();
            if (old && row[2] <= 0) continue;
            if (row[2] === 0 && row[1] === 0 && row[3] === 0) continue;
            rows.push({ uid, row, key: n * 16 + engines });
          } catch (err) {
            if (err !== invalid) throw err;
          }
        }
      }
      return { rows };
    }
    let uid = 0;
    while (true) {
      uid = bits() ? variable() & 2047 : uid + 1;
      if (uid === 2047) break;
      if (bits() || bits(2) === 3) continue;
      i += 34;
      if (bits()) {
        i += 3;
        const len = bits(4);
        i += len;
      }
      for (let n = count(); n > 0; n--) {
        variable();
        for (let j = count(); j > 0; j--) variable();
      }
      const row = position();
      if (layout >= 101431) i++;
      for (let n = limit(u8(), 15); n > 0; n--) {
        const throttle = bits();
        i += throttle ? 24 : 8;
        if (bits()) i += 8;
        i += 16;
      }
      const size = limit(u8(), 8);
      const sensors = Array.from({ length: size }, sensor).filter(Boolean);
      if (size) i += 8;
      const cm = limit(u8(), 2);
      if (cm) i += cm * 16 + 8;
      const targets = Array.from(
        { length: limit(bits(4), 8) },
        designation,
      ).filter((v) => v != null);
      if (bits()) i += 32;
      if (bits()) {
        const n = u32();
        i += n;
      }
      rows.push({ uid, row, sensors, targets });
    }
    const own = [dm(f32()), dm(f32()), dm(f32())];
    if (split && Math.ceil(i / 8) !== bytes.length) throw invalid;
    return { rows, own };
  }

  const last = chain.at(-1);
  if (last.end >= last.file.size)
    fail(
      "没有找到完整战报。请选已结束的客户端对局，或补齐服务器回放的最后一片。",
    );
  const seats = scoreboard(
    new Uint8Array(await last.file.slice(last.end).arrayBuffer()),
  );
  const author = [...seats.values()].find((p) => p.author);
  const scores = [],
    buckets = new Map(),
    votes = new Map(),
    legacy = layout < 101387;
  let frameCount = 0,
    decoded = 0,
    observed = 0;
  function vote(first, n) {
    if (first >= 0 && first + Math.max(...seats.keys()) < 2047)
      votes.set(first, (votes.get(first) || 0) + n);
  }
  function offset() {
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1]);
    if (!best.length || best[0][1] === best[1]?.[1])
      fail("无法用战报或本机位置确认席位，未给航迹猜配机型。");
    return best[0][0];
  }

  const buffer = new Uint8Array(2 * MB);
  function creationBlock(message) {
    if (message[0] === 36) return message.subarray(1);
    let i = 1,
      end = 0;
    function length(n) {
      if (n !== 15) return n;
      for (;;) {
        if (i >= message.length) throw invalid;
        const b = message[i++];
        n += b;
        if (b !== 255) return n;
      }
    }
    while (i < message.length) {
      const tag = message[i++],
        n = length(tag >>> 4);
      if (end + n > buffer.length || i + n > message.length) throw invalid;
      buffer.set(message.subarray(i, i + n), end);
      i += n;
      end += n;
      if (i === message.length) break;
      const d = word(message, i);
      i += 2;
      const repeat = length(tag & 15) + 4;
      if (!d || d > end || end + repeat > buffer.length) throw invalid;
      for (let j = 0; j < repeat; j++, end++) buffer[end] = buffer[end - d];
    }
    return buffer.subarray(0, end);
  }
  function spawns(message) {
    let blob;
    try {
      blob = creationBlock(message);
    } catch (err) {
      if (err === invalid) return;
      throw err;
    }
    // The unit storage record has a transform before the length-prefixed
    // plane ID. Slot and team occur on opposite sides of the strings in
    // the two layouts. Never read the skin, crew or account fields.
    for (let i = 0; i + 66 < blob.length; i++) {
      if (
        blob[i + 1] !== 112 ||
        blob[i] < 44 ||
        blob[i] > 47 ||
        blob[i + 6] !== 4 ||
        blob[i + 7] !== 0 ||
        blob[i + 8] !== 68
      )
        continue;
      const modern = blob[i] === 47;
      const uid = uint(blob, i + 2),
        at = i + (modern ? 61 : 65),
        n = blob[at];
      if (uid >= 2047 || !n || n > 80) continue;
      const code = codeOf(decoder.decode(blob.subarray(at + 1, at + 1 + n)));
      if (!code || code === "dummy_plane") continue;
      let end = at + 1 + n;
      for (let s = 0; s < 3 && end < blob.length; s++) end += 1 + blob[end];
      if (end + 7 > blob.length) continue;
      const slot = uint(blob, modern ? end + 3 : i + 10);
      const seat = seats.get(slot);
      if (!seat || seat.team !== blob[end] || (seat.code && seat.code !== code))
        continue;
      if (seat.uid != null && seat.uid !== uid) continue;
      seat.code = code;
      seat.uid = uid;
      vote(uid - slot, 4);
    }
  }
  for (const [index, p] of chain.entries()) {
    progress("正在读取回放 " + (index + 1) + " / " + chain.length);
    const raw = new Uint8Array(await p.file.slice(0, p.end).arrayBuffer());
    const start = [1234, 1226]
      .map((n) => n + p.settings)
      .find(
        (i) =>
          uint(raw, i) === 0xfd2fb528 ||
          (raw[i] === 120 && (120 * 256 + raw[i + 1]) % 31 === 0),
      );
    if (!start) bad();
    const body = await unpack(raw.subarray(start), raw[start] !== 120);
    let next = null;
    for (const [ms, kind, msg] of packets(body)) {
      if (kind === 5) next = word(msg, 0);
      if (kind === 6 && (msg[0] === 36 || msg[0] === 37)) spawns(msg);
      if (kind !== 4 || uint(msg, 0) !== 0xf0585802) continue;
      const result = credit(ms, msg);
      if (!result) continue;
      scores.push(result);
      const seat = seats.get(result.slot);
      if (
        result.source != null &&
        seat &&
        (!seat.code || seat.code === result.code)
      )
        vote(result.source - seat.slot, 4);
    }
    if (split && next !== (chain[index + 1]?.part ?? null))
      fail("分片衔接失败。请将同一场对局的分片一起选入。");
    const first = legacy ? offset() : 0;
    const known = legacy
      ? new Set([...seats.keys()].map((slot) => first + slot))
      : null;
    for (const [ms, kind, msg] of packets(body)) {
      if (kind !== 2) continue;
      if (++frameCount % 240 === 0)
        progress("正在还原航迹 · " + frameCount + " 帧");
      try {
        const { rows, own } = flightPacket(ms, msg, known);
        if (author && own && own.some((x) => x !== 0)) {
          const matches = rows.filter(({ row }) =>
            own.every((n, j) => n === row[j + 1]),
          );
          if (matches.length === 1) vote(matches[0].uid - author.slot, 1);
        }
        for (const { uid, key = 0, row, sensors, targets } of rows) {
          if (row[2] < -6000) continue;
          if (++observed > 350000) fail("飞行状态过多，请选择较短的空战回放。");
          if (!buckets.has(uid)) buckets.set(uid, new Map());
          const byKind = buckets.get(uid);
          if (!byKind.has(key)) byKind.set(key, []);
          byKind.get(key).push({ row, sensors, targets });
        }
        decoded++;
      } catch (err) {
        if (err !== invalid) throw err;
      }
    }
  }
  if (!frameCount || !observed || decoded < frameCount * 0.9)
    fail("无法可靠读取这版飞行同步记录。请选择兼容的空战回放。");
  const first = offset();
  const idMap = new Map();
  for (const seat of seats.values()) {
    const uid = seat.uid ?? first + seat.slot;
    if (idMap.has(uid)) fail("多个席位对应同一战机，无法确认航迹归属。");
    idMap.set(uid, seat.slot + 1);
  }
  const seatId = (uid) => idMap.get(uid) ?? null;
  const events = [];
  for (const e of scores) {
    const source = seatId(e.source),
      target = seatId(e.target);
    if (e.source != null) {
      if (source == null || source !== e.slot + 1) continue;
      const seat = seats.get(e.slot);
      if (seat.code && e.code !== seat.code)
        fail("同一席位出现不同机型，无法可靠对照。请换单机型空战。");
      seat.code = e.code;
    }
    if (target != null) events.push([e.ms, source, target, e.weapon]);
  }
  const flights = {};
  let samples = 0;
  for (const p of seats.values()) {
    const id = p.slot + 1,
      groups = buckets.get(p.uid ?? first + p.slot);
    if (!groups) continue;
    const selected = [...groups.values()].sort(
      (a, b) => b.length - a.length,
    )[0];
    const segments = [],
      radar = [];
    let group = [];
    function finish() {
      if (group.length >= 2) {
        const [ms, x, y, z] = group[0].row;
        const packed = new Uint8Array(group.length * 16),
          view = data(packed);
        let prev = group[0].row;
        for (let i = 0; i < group.length; i++) {
          const { row, sensors, targets } = group[i];
          for (let j = 0; j < 4; j++)
            view.setInt16(16 * i + j * 2, row[j] - prev[j], true);
          view.setUint32(16 * i + 8, row[4], true);
          view.setUint32(16 * i + 12, row[5], true);
          prev = row;
          if (sensors?.length) {
            const tracks = targets.map(seatId).filter(Boolean);
            for (const s of sensors)
              if (s[4]) s[4] = s[4].map(seatId).filter(Boolean);
            radar.push([row[0], sensors, tracks]);
          }
        }
        samples += group.length;
        segments.push([ms, x, y, z, packed]);
      }
      group = [];
    }
    for (const entry of selected) {
      const a = group.at(-1)?.row,
        b = entry.row;
      if (a) {
        const dt = b[0] - a[0];
        if (
          dt <= 0 ||
          dt > 800 ||
          Math.hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]) > dt * 5.5
        )
          finish();
      }
      group.push(entry);
    }
    finish();
    if (segments.length)
      flights[id] = {
        team: p.team,
        kills: p.kills,
        code: p.code,
        segments,
        radar,
      };
  }
  if (
    ![1, 2].every((team) => Object.values(flights).some((f) => f.team === team))
  )
    fail("没有读到双方连续航迹。请使用空战回放。");
  const owner = author && flights[author.slot + 1] ? author.slot + 1 : null;
  const losses = events.filter(
    (e) => flights[e[2]] && (!e[1] || flights[e[1]]),
  );
  return {
    local: true,
    layout,
    split,
    owner,
    flights,
    samples,
    events: losses,
    frameCount,
    decoded,
  };
}

// The worker source is fixed when the page loads. Opening a file never
// resolves a script URL, including in the self-contained offline edition.
function connectWarReplay(onResult, onClear, onPause) {
  const modal = $("replayDialog"),
    picker = $("replayInput"),
    status = $("importProgress");
  const script = new Blob(
    [
      loadReplayZstd.toString(),
      "\n",
      parseWarReplay.toString(),
      `
self.onmessage = async ({data}) => {
 try {
  const replay=await parseWarReplay(data,progress=>self.postMessage({progress}))
  const buffers=Object.values(replay.flights).flatMap(f=>f.segments.map(s=>s[4].buffer))
  self.postMessage({replay},buffers)
 }catch(error){
  const message=/^[\u4e00-\u9fff]/.test(error.message)?error.message:"未能解开这份回放，请检查分片是否完整或尝试其他游戏版本。"
  self.postMessage({error:message})
 }
}
`,
    ],
    { type: "text/javascript" },
  );
  let worker;
  function stop() {
    worker?.terminate();
    worker = null;
    picker.value = "";
    $("dismissReplay").textContent = "关闭";
    $("pickReplay").disabled = false;
  }
  function open() {
    if (!modal.open) {
      onPause();
      status.textContent = "";
      modal.showModal();
    }
  }
  function read(files) {
    if (!files.length) return;
    open();
    stop();
    status.textContent = "正在本机读取…";
    $("pickReplay").disabled = true;
    $("dismissReplay").textContent = "取消读取";
    const url = URL.createObjectURL(script);
    let w;
    try {
      w = new Worker(url);
    } catch {
      stop();
      status.textContent = "浏览器无法启动本机解析线程，请用新版浏览器打开。";
      return;
    } finally {
      URL.revokeObjectURL(url);
    }
    worker = w;
    w.onerror = () => {
      if (worker !== w) return;
      stop();
      status.textContent = "解析线程已停止。请检查文件是否完整。";
    };
    w.onmessage = ({ data }) => {
      if (worker !== w || !modal.open) return;
      if (data.progress) {
        status.textContent = data.progress;
        return;
      }
      stop();
      if (data.error) {
        status.textContent = data.error;
        return;
      }
      try {
        onResult(data.replay);
        modal.close();
      } catch {
        status.textContent = "航迹无法构成可读的空战，请换一份完整回放。";
      }
    };
    w.postMessage(files);
  }
  $("replayOpen").onclick = open;
  $("clearReplay").onclick = onClear;
  $("dismissReplay").onclick = () => {
    stop();
    modal.close();
  };
  modal.oncancel = stop;
  $("pickReplay").onclick = () => picker.click();
  picker.onchange = () => read([...picker.files]);
  for (const type of ["dragover", "drop"])
    document.addEventListener(type, (e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      if (
        type === "drop" &&
        !document.querySelector("dialog[open]:not(#replayDialog)")
      )
        read([...e.dataTransfer.files]);
    });
}
