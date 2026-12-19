const D = Math.PI / 180,
  { sin, cos, hypot, atan2, min, max } = Math,
  clamp = (v, a, b) => min(b, max(a, v));
const radar = (u) => catalog[u.t].scans[u.mode] ?? null;
const wrap = (v) => (((v % 360) + 540) % 360) - 180;
const displayArea = (x) => x.toFixed(x < 1 ? 3 : 2);
function airframeMesh({ length, span, shape, engines = 1 }) {
  const { sin, cos } = Math,
    D = Math.PI / 180;
  const faces = [],
    w = length ? (span / length) * 0.5 : 0.5;
  function face(l, ...v) {
    faces.push([l, v]);
  }
  function box(x, y, z, a, b, c, l) {
    const ring = (h) =>
      [
        [-a, -c],
        [a, -c],
        [a, c],
        [-a, c],
      ].map(([i, j]) => [i + x, h, z + j]);
    let lo = ring(y - b),
      hi = ring(y + b);
    face(l, ...hi);
    face(l - 22, ...lo);
    for (let i = 0; i < 4; i++) {
      let j = (i + 1) % 4;
      face(l - 12 - i * 4, lo[i], hi[i], hi[j], lo[j]);
    }
  }
  function hull(x, y, s, rows, l) {
    let prev;
    for (const [z, a, b, h = 0] of rows) {
      let r = Array.from({ length: 10 }, (_, i) => [
        x + a * s * cos(i * 36 * D),
        y + (h + b * sin(i * 36 * D)) * s,
        z,
      ]);
      if (prev)
        for (let i = 0; i < 10; i++) {
          let j = (i + 1) % 10;
          face(
            l + 20 * sin(i * 36 * D) - 9 * cos(i * 36 * D),
            prev[i],
            prev[j],
            r[j],
            r[i],
          );
        }
      else face(l - 25, ...r);
      prev = r;
    }
    face(l - 20, ...prev);
  }
  if (shape === "nighthawk") {
    for (let s of [-1, 1]) {
      const nose = [0, 0, 0.5],
        top = [0, 0.115, 0.12],
        aft = [0, 0.078, -0.28],
        wing = [s * w, 0, -0.37],
        end = [s * 0.104, 0, -0.48],
        lip = [s * 0.11, 0.04, 0.19];
      face(44, nose, top, lip);
      face(29, lip, top, aft);
      face(53, lip, aft, wing);
      face(39, wing, aft, end);
      face(35, end, aft, [0, 0, -0.4]);
      face(
        28,
        [s * 0.065, 0, -0.28],
        [s * 0.15, 0.14, -0.41],
        [s * 0.182, 0.157, -0.5],
        end,
      );
    }
  } else if (["lightning", "falcon"].includes(shape)) {
    const dual = shape === "falcon";
    hull(
      0,
      0,
      1,
      [
        [-0.42, 0.067, 0.041],
        [-0.18, 0.103, 0.067],
        [0.052, 0.105, 0.063],
        [0.17, 0.074, 0.065],
        [0.33, 0.046, 0.041],
        [0.5, 0, 0],
      ],
      48,
    );
    for (let s of [-1, 1]) {
      const pt = (x, z, y = 0) => [x * s, y, z];
      const tip = pt(w, dual ? -0.145 : -0.106),
        edge = pt(w * 0.95, dual ? -0.245 : -0.188),
        joint = pt(0.12, -0.15, 0.042);
      face(
        57,
        pt(0.05, 0.225, 0.017),
        tip,
        edge,
        pt(0.125, -0.3),
        pt(0.06, -0.31),
      );
      face(71, pt(0.065, 0.2, 0.032), tip, joint);
      face(
        48,
        pt(0.063, 0.235, 0.031),
        pt(0.13, 0.102, 0.044),
        pt(0.12, -0.16, 0.047),
        pt(0.055, -0.238, 0.056),
      );
      face(
        81,
        pt(w * 0.88, dual ? -0.106 : -0.071, 0.008),
        tip,
        edge,
        pt(w * 0.88, dual ? -0.236 : -0.201, 0.008),
      );
      face(50, tip, edge, pt(0.125, -0.3), joint);
      face(
        39,
        pt(0.04, -0.24, 0.02),
        pt(0.205, -0.405, 0.009),
        pt(0.177, -0.48),
        pt(0.04, -0.405),
      );
      face(
        63,
        pt(0.086, -0.135, 0.032),
        pt(dual ? 0.126 : 0.151, -0.327, 0.16),
        pt(dual ? 0.131 : 0.155, -0.403, 0.154),
        pt(0.08, -0.38, 0.018),
      );
      face(
        38,
        pt(0.087, -0.22, 0.03),
        pt(dual ? 0.126 : 0.151, -0.327, 0.16),
        pt(dual ? 0.131 : 0.155, -0.403, 0.154),
      );
      face(
        20,
        pt(0.051, 0.16, 0.045),
        pt(0.104, 0.115, 0.018),
        pt(0.108, 0.15, -0.026),
        pt(0.06, 0.2, -0.02),
      );
      if (dual || s === 1)
        hull(
          dual ? s * 0.053 : 0,
          0,
          dual ? 0.7 : 1,
          [
            [-0.49, 0.043, 0.042],
            [-0.433, 0.057, 0.056],
            [-0.24, 0.065, 0.062],
          ],
          28,
        );
    }
    hull(
      0,
      0.052,
      1,
      [
        [0.04, 0, 0],
        [0.147, 0.042, 0.043],
        [0.244, 0.03, 0.036],
        [0.322, 0, 0],
      ],
      22,
    );
  } else if (shape === "prop") {
    hull(
      0,
      0,
      1,
      [
        [-0.5, 0.01, 0.016, 0],
        [-0.31, 0.03, 0.04, 0],
        [0.06, 0.063, 0.077, 0.005],
        [0.31, 0.067, 0.067, 0],
        [0.45, 0.035, 0.042, 0],
        [0.5, 0.002, 0.002, 0],
      ],
      57,
    );
    hull(
      0,
      0.07,
      1,
      [
        [-0.15, 0.005, 0.002, 0],
        [0.05, 0.038, 0.037, 0],
        [0.16, 0.024, 0.006, 0],
      ],
      26,
    );
    for (const sign of [-1, 1]) {
      const x = sign * w;
      face(
        67,
        [0, 0, 0.23],
        [x * 0.93, 0.045, 0.12],
        [x, 0.05, 0.08],
        [x, 0.05, 0.015],
        [x * 0.94, 0.044, -0.04],
        [0, 0, -0.115],
      );
      face(
        50,
        [0, 0, -0.28],
        [x * 0.38, 0.015, -0.38],
        [x * 0.34, 0.014, -0.47],
        [0, 0, -0.46],
      );
    }
    face(
      54,
      [0, 0, -0.49],
      [0, 0.15, -0.47],
      [0, 0.145, -0.41],
      [0, 0.01, -0.29],
    );
    const pods =
      engines >= 4
        ? [-0.65, -0.33, 0.33, 0.65]
        : engines === 3
          ? [-0.46, 0, 0.46]
          : engines === 2
            ? [-0.44, 0.44]
            : [0];
    for (const offset of pods) {
      const x = offset * w,
        z = offset ? 0.31 : 0.49;
      if (offset)
        hull(
          x,
          0,
          1,
          [
            [-0.12, 0.008, 0.01, 0],
            [0.06, 0.052, 0.051, 0],
            [0.26, 0.05, 0.05, 0],
            [z, 0.016, 0.016, 0],
          ],
          45,
        );
      for (let k = 0; k < 3; k++) {
        const a = 120 * k * D;
        face(
          32,
          [x, 0, z],
          [x + 0.16 * cos(a), 0.16 * sin(a), z],
          [x + 0.16 * cos(a + 0.12), 0.16 * sin(a + 0.12), z],
        );
      }
    }
  } else if (length) {
    const delta = shape === "delta" || shape === "canard",
      twin = shape === "twin" || shape === "eagle";
    if (shape === "canard")
      for (let i of [-1, 1])
        face(
          76,
          [0, 0, 0.315],
          [i * 0.15, 0.158, 0.02],
          [i * 0.133, 0.121, 0.019],
          [0, 0, 0.198],
        );
    hull(
      0,
      0,
      1,
      [
        [-0.46, 0.052, 0.045],
        [-0.23, 0.077, 0.063],
        [0.08, 0.068, 0.063],
        [0.3, 0.048, 0.048],
        [0.44, 0.021, 0.023],
        [0.5, 0.002, 0.002],
      ],
      57,
    );
    hull(
      0,
      0.05,
      1,
      [
        [0.04, 0.009, 0.005],
        [0.16, 0.041, 0.048],
        [0.25, 0.033, 0.04],
        [0.31, 0, 0],
      ],
      21,
    );
    for (let i of [-1, 1]) {
      let p = (x, z, y = 0) => [i * x, y, z];
      face(
        68,
        p(0.022, 0.25),
        p(w, delta ? -0.26 : -0.11),
        p(w, delta ? -0.34 : -0.21),
        p(0.028, delta ? -0.37 : -0.23),
      );
      face(43, p(0.065, -0.14), p(w, -0.19), p(0.05, -0.215));
      if (!delta)
        face(
          60,
          p(0.025, -0.22),
          p(w * 0.59, -0.4),
          p(w * 0.55, -0.47),
          p(0.02, -0.45),
        );
      box(i * w, 0, delta ? -0.28 : -0.13, 0.005, 0.006, 0.071, 82);
      if (twin || i === 1) {
        let x = twin ? 0.069 : 0;
        face(
          53,
          p(x, -0.14, 0.028),
          p(x + 0.014, -0.37, 0.18),
          p(x + 0.014, -0.435, 0.175),
          p(x, -0.45, 0.025),
        );
        hull(
          i * x,
          0,
          0.72,
          [
            [-0.5, 0.06, 0.056],
            [-0.38, 0.073, 0.07],
            [-0.11, 0.074, 0.071],
            [0.105, 0.05, 0.05],
          ],
          34,
        );
      }
    }
  } else if (shape === "heli") {
    hull(
      0,
      0,
      1,
      [
        [-0.5, 0.01, 0.017, 0.06],
        [-0.16, 0.036, 0.04],
        [0.1, 0.086, 0.084],
        [0.28, 0.068, 0.06],
        [0.38, 0, 0],
      ],
      45,
    );
    box(0, 0, 0, 0.21, 0.014, 0.05, 67);
    box(0, 0.105, 0.03, 0.015, 0.07, 0.015, 38);
    box(0, 0.15, 0.03, 0.5, 0.004, 0.013, 72);
    box(0, 0.15, 0.03, 0.013, 0.004, 0.5, 72);
    box(0, 0.087, -0.45, 0.012, 0.068, 0.04, 70);
    box(0, 0.19, 0.03, 0.05, 0.024, 0.05, 33);
  } else {
    if (shape === "ground") {
      box(0, 0, 0, 0.21, 0.09, 0.4, 58);
      for (let i of [-1, 1]) box(0.208 * i, -0.04, 0, 0.048, 0.083, 0.43, 28);
      for (let i of [-1, 1]) box(0.076 * i, 0.2, 0.26, 0.012, 0.012, 0.24, 75);
    } else {
      hull(
        0,
        0,
        1,
        [
          [-0.5, 0.065, 0.04],
          [-0.32, 0.088, 0.063],
          [0.28, 0.082, 0.06],
          [0.5, 0.001, 0.055],
        ],
        54,
      );
      box(0, 0.067, 0.22, 0.041, 0.03, 0.05, 70);
    }
    const s = shape === "ground" ? 1 : 0.38;
    box(0, 0.13 * s + 0.045, -0.04, 0.142 * s, 0.08 * s, 0.17 * s, 64);
    box(0, 0.29 * s + 0.045, -0.12, 0.016 * s, 0.12 * s, 0.016 * s, 50);
    box(0, 0.38 * s + 0.045, -0.12, 0.145 * s, 0.057 * s, 0.018 * s, 76);
  }
  return faces;
}
const hangarProfiles = {"a-20g":[14.63,18.693,"prop",2,null],"a-26b":[15.469,21.336,"prop",2,null],"a-26b_10":[15.469,21.336,"prop",2,null],"a-26c":[15.621,21.336,"prop",2,null],"a-26c-45-dt":[15.621,21.336,"prop",2,null],"a-35b":[12.1158,14.63,"prop",1,null],"a2d":[12.5984,15.24,"prop",2,null],"a5m4":[7.565,11.0,"prop",1,null],"a5m4_hagiri":[7.565,11.0,"prop",1,null],"a6m2_mod11":[9.05,11.8,"prop",1,null],"a6m2_n_zero":[9.05,11.8,"prop",1,null],"a6m2_zero":[9.05,11.8,"prop",1,null],"a6m2_zero_china":[9.05,11.8,"prop",1,null],"a6m3_mod22_zero":[9.05,12.0,"prop",1,null],"a6m3_mod22ko_zero":[9.05,12.0,"prop",1,null],"a6m3_zero":[9.05,11.0,"prop",1,null],"a6m5_zero":[9.05,11.0,"prop",1,null],"a6m5_zero_china":[9.05,11.0,"prop",1,null],"a6m5hei":[9.05,11.0,"prop",1,null],"a6m5ko":[9.05,11.0,"prop",1,null],"a6m5otsu":[9.05,11.0,"prop",1,null],"a6m6c":[9.05,11.0,"prop",1,null],"a7m1":[10.984,14.0,"prop",1,null],"a7m2":[10.984,14.0,"prop",1,null],"a_109_eoa2":[16.0,3.4,"heli",2,null],"a_10a_early":[10.8,17.5,"jet",2,null],"a_10a_late":[10.8,17.5,"jet",2,null],"a_10c":[10.8,17.5,"jet",2,null],"a_129_a":[16.0,3.4,"heli",2,null],"a_129_cbt":[16.0,3.4,"heli",2,null],"a_129_d":[16.0,3.4,"heli",2,null],"a_20g_30_ussr":[14.63,18.693,"prop",2,null],"a_29_hudson":[13.51,19.96,"prop",2,null],"a_4b":[11.9967,8.382,"jet",3,null],"a_4e_early":[11.9967,8.382,"jet",3,null],"a_4e_early_iaf":[12.59,8.382,"jet",3,null],"a_4e_late_iaf":[12.59,8.382,"jet",3,null],"a_4h":[11.9967,8.382,"jet",3,null],"a_4n":[12.59,8.382,"jet",3,null],"a_4ptm_malaysia":[11.9967,8.382,"jet",3,null],"a_5c":[15.415,9.68,"jet",2,null],"a_6e_tram":[16.688,16.1544,"jet",2,null],"a_7d":[14.06,11.8049,"jet",1,null],"a_7e":[14.06,11.8049,"jet",1,null],"a_7e_greece":[14.06,11.8049,"jet",1,null],"a_7e_thailand":[14.06,11.8049,"jet",1,null],"a_7h_greece":[14.06,11.8049,"jet",1,null],"a_7k":[14.06,11.8049,"jet",1,null],"ab_205a_1":[12.98,3.2,"heli",1,null],"ah_1f":[17.51,3.2,"heli",1,null],"ah_1f_event":[17.51,3.2,"heli",1,null],"ah_1f_iaf":[17.51,3.2,"heli",1,null],"ah_1g":[17.51,3.2,"heli",1,null],"ah_1g_iaf":[17.51,3.2,"heli",1,null],"ah_1q_iaf":[17.51,3.2,"heli",1,null],"ah_1s":[17.51,3.2,"heli",1,null],"ah_1s_early":[17.51,3.2,"heli",1,null],"ah_1s_late":[17.51,3.2,"heli",1,null],"ah_1w":[16.0,4.0,"heli",2,null],"ah_1w_china":[16.0,4.0,"heli",2,null],"ah_1z":[16.0,4.0,"heli",2,null],"ah_2_rooivalk":[16.3,6.3,"heli",2,null],"ah_56a":[17.51,8.0,"heli",1,null],"ah_60_iaf":[16.0,5.8,"heli",2,null],"ah_64a":[16.0,4.9,"heli",2,null],"ah_64a_greece_usa":[16.0,4.9,"heli",2,null],"ah_64a_iaf":[16.0,4.9,"heli",2,null],"ah_64a_killstreak":[16.0,4.9,"heli",2,null],"ah_64a_peten":[16.0,4.9,"heli",2,null],"ah_64a_peten_iaf":[16.0,4.9,"heli",2,null],"ah_64d":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64d_i_saraph":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64d_japan":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64d_lightweight_japan":[16.0,4.9,"heli",2,null],"ah_64d_netherlands":[16.0,4.9,"heli",2,null],"ah_64e":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64e_britain":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64e_china":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64e_indonesia":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_64e_netherlands":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ah_6m":[17.5,4.0,"heli",1,null],"ah_mk1":[16.0,4.9,"heli",2,null,"AN/APG-78"],"ahs":[16.0,4.9,"heli",2,null],"aichi_e13a":[11.49,14.5,"prop",1,null],"alpha_jet_a":[12.465,9.114,"jet",2,null],"alpha_jet_a_jabog41":[12.465,9.114,"jet",2,null],"alpha_jet_a_thailand":[12.465,9.114,"jet",2,null],"alpha_jet_e":[12.465,9.114,"jet",2,null],"alpha_jet_th_phase_1":[12.465,9.114,"jet",2,null],"am_1_mauler":[12.75,15.26,"prop",1,null],"amx":[13.23,8.87,"jet",1,null],"amx_a_1a_brazil":[13.23,8.87,"jet",1,null],"ar_2":[12.78,18.0,"prop",2,null],"arado-196a-3":[10.98,12.44,"prop",1,null],"arado-196a-5":[10.98,12.44,"prop",1,null],"arado-234":[12.65,14.41,"jet",4,null],"arado-234_hockey":[12.65,14.41,"jet",2,null],"arado-234c-3":[12.65,14.41,"jet",4,null],"arado_234b_2_mt":[12.65,14.41,"jet",4,null],"attaker_fb1":[11.58,11.277,"jet",1,null],"attaker_fb2":[11.58,11.277,"jet",1,null],"av_8a":[14.3,7.7,"jet",1,null],"av_8b_na":[14.12,9.25,"jet",1,null],"av_8b_plus":[14.12,9.25,"jet",1,null,"AN/APG-65"],"av_8b_plus_italy":[14.12,9.25,"jet",1,null,"AN/APG-65"],"av_8c":[14.3,7.7,"jet",1,null],"av_8s_late_thailand":[14.3,7.7,"jet",1,null],"av_8s_thailand":[14.3,7.7,"jet",1,null],"avenger_mk1":[12.23,16.505,"prop",1,null],"aw_159":[16.0,4.5,"heli",2,null],"aw_249_pre_serie":[16.0,4.9,"heli",2,null],"b-17e":[22.496,31.632,"prop",4,null],"b-17e_japan":[22.496,31.632,"prop",4,null],"b-17e_late":[22.496,31.632,"prop",4,null],"b-17g":[22.781,31.632,"prop",4,null],"b-17g_china_rocaf":[22.781,31.632,"prop",4,null],"b-17g_iaf":[22.781,31.632,"prop",4,null],"b-17g_luftwaffe":[22.781,31.632,"prop",4,null],"b-29":[30.175,43.047,"prop",4,null],"b-29_france_killstreak":[30.175,43.047,"prop",4,null],"b-29_germany_killstreak":[30.175,43.047,"prop",4,null],"b-29_iaf_killstreak":[30.175,43.047,"prop",4,null],"b-29_italy_killstreak":[30.175,43.047,"prop",4,null],"b-29_japan_killstreak":[30.175,43.047,"prop",4,null],"b-29_killstreak":[30.175,43.047,"prop",4,null],"b-29_sweden_killstreak":[30.175,43.047,"prop",4,null],"b-29_uk_killstreak":[30.175,43.047,"prop",4,null],"b-57":[19.96,19.51,"jet",2,null],"b-57b":[19.96,19.51,"jet",2,null],"b5n2":[11.3,15.518,"prop",1,null],"b6n1":[10.865,14.894,"prop",1,null],"b6n2":[10.865,14.894,"prop",1,null],"b6n2a":[10.865,14.894,"prop",1,null],"b7a2":[11.49,14.4,"prop",1,null],"b7a2_homare_23":[11.49,14.4,"prop",1,null],"b_10b":[13.63,21.5,"prop",2,null],"b_18a":[17.63,27.9,"prop",2,null],"b_18a_skeleton_turrets":[17.63,27.9,"prop",2,null],"b_18a_test":[17.63,27.9,"prop",2,null],"b_24d":[20.4724,33.528,"prop",4,null],"b_24d_luftwaffe":[20.4724,33.528,"prop",4,null],"b_24m_china_plaaf":[20.4724,33.528,"prop",4,null],"b_25j_1":[16.307,20.604,"prop",2,null],"b_25j_20":[16.307,20.604,"prop",2,null],"b_25j_30":[16.307,20.604,"prop",2,null],"b_25j_30_china":[16.307,20.604,"prop",2,null],"b_25j_30_france":[16.307,20.604,"prop",2,null],"b_25j_30_vvs_ussr":[16.307,20.604,"prop",2,null],"b_26b_c":[17.73,21.64,"prop",2,null],"b_26b_indonesia_kalong":[15.469,21.336,"prop",2,null],"b_26c_france":[17.73,21.64,"prop",2,null],"b_33_indonesia":[11.12,13.4,"prop",1,null],"b_34":[16.9,19.96,"prop",2,null],"b_48_firecrest":[11.976,13.7,"prop",1,null],"b_52h":[48.0,56.0,"jet",8,null],"b_57b_japan_killstreak":[19.96,19.51,"jet",2,null],"b_57b_killstreak":[19.96,19.51,"jet",2,null],"b_66b":[22.8,22.09,"jet",14,null],"ba_65_a80":[9.889,12.0,"prop",1,null],"ba_65_k14_l":[9.53,12.0,"prop",1,null],"bb-1":[10.25,14.3,"prop",1,null],"be_6":[23.0,33.0,"prop",2,null],"beaufighter_mk21":[12.7,17.63,"prop",2,null],"beaufighter_mk6c":[12.7,17.63,"prop",2,null],"beaufighter_mkx":[12.7,17.63,"prop",2,null],"beaufort_mkviii":[13.462,17.6275,"prop",2,null],"bf-109e-1":[8.738,9.867,"prop",1,null],"bf-109e-3":[8.738,9.867,"prop",1,null],"bf-109e-3_tl":[8.738,9.867,"prop",1,null],"bf-109e-4":[8.738,9.867,"prop",1,null],"bf-109e-7":[8.738,9.867,"prop",1,null],"bf-109f-1":[9.16,9.86,"prop",1,null],"bf-109f-2":[9.16,9.86,"prop",1,null],"bf-109f-4":[9.16,9.86,"prop",1,null],"bf-109f-4_hungary":[9.16,9.86,"prop",1,null],"bf-109f-4_trop":[9.16,9.86,"prop",1,null],"bf-109g-10":[9.16,9.86,"prop",1,null],"bf-109g-14":[9.16,9.86,"prop",1,null],"bf-109g-14as":[9.16,9.86,"prop",1,null],"bf-109g-2":[9.16,9.86,"prop",1,null],"bf-109g-2_finland":[9.16,9.86,"prop",1,null],"bf-109g-2_hungary":[9.16,9.86,"prop",1,null],"bf-109g-2_romania":[9.16,9.86,"prop",1,null],"bf-109g-6":[9.16,9.86,"prop",1,null],"bf-109g-6_erla_finland":[9.16,9.86,"prop",1,null],"bf-109g-6_finland":[9.16,9.86,"prop",1,null],"bf-109k-4":[9.16,9.86,"prop",1,null],"bf-109z":[9.048,13.27,"prop",2,null],"bf-110c-4":[12.65,16.276,"prop",2,null],"bf-110f-2":[12.65,16.276,"prop",2,null],"bf-110g-2":[12.65,16.276,"prop",2,null],"bf2c_1":[7.14,12.76,"prop",1,null],"bf_109t_2":[8.738,11.1,"prop",1,null],"bf_110g_4":[12.65,16.276,"prop",2,null],"bf_110g_4_hungary":[12.65,16.276,"prop",2,null],"blenheim_mkiv":[12.7,17.17,"prop",2,null],"bo_105cb2":[16.0,4.0,"heli",2,null],"bo_105pah1":[16.0,4.0,"heli",2,null],"bo_105pah1_a1":[16.0,4.0,"heli",2,null],"boomerang_mkii":[8.17483,10.9728,"prop",1,null],"boston_mk_1":[14.32,18.694,"prop",2,null],"br_20_dr":[16.175,21.56,"prop",2,null],"br_20m_m1":[16.175,21.56,"prop",2,null],"br_693_ab2":[9.69,15.36,"prop",2,null],"breda_88":[10.75,15.6,"prop",2,null],"brigand_b1":[14.15,22.05,"prop",2,null],"btd-1":[11.765,13.716,"prop",1,null],"buccaneer_s1":[16.95,12.9,"jet",2,null],"buccaneer_s2":[16.95,12.9,"jet",2,null],"buccaneer_s2b":[16.95,12.9,"jet",2,null],"bv-138c-1":[19.9,26.936,"prop",3,null],"bv-238":[43.35,60.0,"prop",6,null],"c_3604":[10.25,13.74,"prop",1,null],"ca_27_mk32_malaysia":[11.42,11.32,"jet",1,null],"ca_27_mk32_raaf":[11.42,11.32,"jet",1,null],"canberra_bimk6":[19.96,19.51,"jet",2,null],"canberra_bimk6_france_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_germany_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_iaf_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_italy_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_japan_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_sweden_killstreak":[19.96,19.51,"jet",2,null],"canberra_bimk6_usa_killstreak":[19.96,19.51,"jet",2,null],"canberra_bmk2":[19.96,19.51,"jet",2,null],"cf_188a_canada":[17.1,11.5,"jet",2,null,"AN/APG-65"],"corsair_fmk2":[10.26,12.13,"prop",1,null],"d3a1":[10.195,14.53,"prop",1,null],"d4y1":[10.244,11.5,"prop",1,null],"d4y2":[10.244,11.5,"prop",1,null],"d4y3":[10.22,11.5,"prop",1,null],"db_3a":[14.79,21.44,"prop",2,null],"db_3a_china":[14.79,21.44,"prop",2,null],"db_3b":[14.79,21.44,"prop",2,null],"db_7":[14.32,18.694,"prop",2,null],"db_lk":[9.78,21.6,"prop",2,null],"dh_110_sea_vixen":[16.33,15.24,"jet",2,null,"AI Mk.18"],"do_17e_1":[16.25,18.0,"prop",2,null],"do_17z_2":[15.8,18.0,"prop",2,null],"do_17z_7":[15.8,18.0,"prop",2,null],"do_217e_2":[18.2,19.0,"prop",2,null],"do_217e_4":[18.2,19.0,"prop",2,null],"do_217j_1":[18.2,19.0,"prop",2,null],"do_217k_1":[18.2,19.0,"prop",2,null],"do_217m_1":[18.2,19.0,"prop",2,null],"do_217n_1":[18.2,19.0,"prop",2,null],"do_335a_1":[13.85,13.8,"prop",2,null],"do_335b_2":[13.85,13.8,"prop",2,null],"douglas_a_1h":[11.6839,15.24,"prop",1,null],"douglas_ad_2":[11.6839,15.24,"prop",1,null],"douglas_ad_4":[11.6839,15.24,"prop",1,null],"douglas_ad_4_france":[11.6839,15.24,"prop",1,null],"douglas_ad_4na_france":[11.6839,15.24,"prop",1,null],"e7k2":[10.5,14.33,"prop",1,null],"e8n2":[8.81,10.98,"prop",1,null],"ef_2000_aesa":[15.96,10.95,"jet",2,null,"CAPTOR-E"],"ef_2000_block_10":[15.96,10.95,"jet",2,null,"CAPTOR-M"],"ef_2000_fgr4":[15.96,10.95,"jet",2,null,"CAPTOR-M"],"ef_2000_typhoon_aesa":[15.96,10.95,"jet",2,null,"CAPTOR-E"],"ef_2000a":[15.96,10.95,"jet",2,null,"CAPTOR-M"],"ef_2000a_aesa":[15.96,10.95,"jet",2,null,"CAPTOR-E"],"er-2_ach30b_early":[16.58,23.08,"prop",2,null],"er-2_ach30b_late":[16.58,23.08,"prop",2,null],"er-2_m105_mv3":[16.4,21.686,"prop",2,null],"er-2_m105_tat":[16.4,21.686,"prop",2,null],"er-2_m105r_lu2b":[16.4,21.686,"prop",2,null],"er-2_m105r_tat":[16.4,21.686,"prop",2,null],"etndard_4m":[14.35,9.6,"jet",1,null,"DRAA 3D AIDA"],"f-100a_china":[13.533,11.8262,"jet",1,null],"f-100d":[13.533,11.8262,"jet",1,null],"f-100d_france":[13.533,11.8262,"jet",1,null],"f-104c":[16.7,6.69,"jet",1,null,"AN/ASG-14"],"f-104g":[16.7,6.69,"jet",1,null,"NASARR"],"f-104g_belgium":[16.7,6.69,"jet",1,null,"NASARR"],"f-104g_china":[16.7,6.69,"jet",1,null,"NASARR"],"f-104g_italy":[16.7,6.69,"jet",1,null,"NASARR"],"f-104j":[16.7,6.69,"jet",1,null,"NASARR"],"f-104s":[16.7,6.69,"jet",1,null,"NASARR"],"f-104s_asa":[16.7,6.69,"jet",1,null,"US R21G M1"],"f-104s_cb":[16.7,6.69,"jet",1,null,"NASARR"],"f-105d":[19.6,10.63,"jet",1,null,"AN/ASG-19"],"f-4c":[17.0,11.7,"jet",2,null,"AN/APQ-72"],"f-4e":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4e_iaf":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4e_kurnass_2000":[17.0,11.7,"jet",2,null,"AN/APG-76 / AN/ASX-1"],"f-4ej":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4ej_adtw":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4ej_kai":[17.0,11.7,"jet",2,null,"AN/APG-66"],"f-4f":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4f_kws_lv":[17.0,11.7,"jet",2,null,"AN/APG-65"],"f-4f_late":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f-4j":[17.0,11.7,"jet",2,null,"AN/APG-59"],"f-4jk":[17.0,11.7,"jet",2,null,"AN/APG-59"],"f-4k":[17.0,11.7,"jet",2,null,"AN/APG-59"],"f-4m_fgr2":[17.0,11.7,"jet",2,null,"AN/APG-59"],"f-4s":[17.0,11.7,"jet",2,null,"AN/APG-59"],"f-5a":[14.48,7.67,"jet",2,null],"f-5a_china":[14.48,7.67,"jet",2,null],"f-5a_thailand":[14.48,7.67,"jet",2,null],"f-5ag_norway":[14.48,7.67,"jet",2,null],"f-5c":[14.48,7.67,"jet",2,null],"f-5e":[14.68,8.14,"jet",2,null,"AN/APQ-159"],"f-5e_aidc":[14.68,8.14,"jet",2,null,"AN/APQ-159"],"f-5e_fcu_thailand":[14.68,8.14,"jet",2,null,"AN/APQ-159"],"f-5e_switzerland":[14.68,8.14,"jet",2,null,"AN/APQ-159"],"f-5t_thailand":[14.68,8.14,"jet",2,null,"AN/APQ-159"],"f-5th_thailand":[14.68,8.14,"jet",2,null,"ELTA EL/M-2032"],"f-80":[10.49,11.81,"jet",1,null],"f-80a":[10.49,11.81,"jet",1,null],"f-82e":[11.8872,15.621,"prop",2,null],"f-84b":[11.3,11.2,"jet",1,null],"f-84f":[13.23,10.24,"jet",1,null],"f-84f_france":[13.23,10.24,"jet",1,null],"f-84f_germany":[13.23,10.24,"jet",1,null],"f-84f_iaf":[13.23,10.24,"jet",1,null],"f-84f_israel_iaf":[13.23,10.24,"jet",1,null],"f-84f_italy":[13.23,10.24,"jet",1,null],"f-84g":[11.3,11.2,"jet",1,null],"f-84g-31-re_china":[11.3,11.2,"jet",1,null],"f-84g_china":[11.3,11.2,"jet",1,null],"f-84g_france":[11.3,11.2,"jet",1,null],"f-84g_greece":[11.3,11.2,"jet",1,null],"f-84g_italy":[11.3,11.2,"jet",1,null],"f-84g_thailand":[11.3,11.2,"jet",1,null],"f-86_canadair_german":[11.42,11.97,"jet",1,null],"f-86_cl_13_mk4_italy":[11.42,11.97,"jet",1,null],"f-86_cl_13b_mk6":[11.42,11.32,"jet",1,null],"f-86a-5":[11.42,11.97,"jet",1,null],"f-86f-2":[11.42,11.97,"jet",1,null],"f-86f-25":[11.42,11.97,"jet",1,null],"f-86f-30_china":[11.42,11.97,"jet",1,null],"f-86f-30_japan":[11.42,11.97,"jet",1,null],"f-86f-35":[11.42,11.97,"jet",1,null],"f-86f-40_china":[11.42,11.97,"jet",1,null],"f-86f-40_japan":[11.42,11.97,"jet",1,null],"f-86f-40_japan_blue_impulse":[11.42,11.97,"jet",1,null],"f-89d":[16.4084,17.05,"jet",2,null],"f-8e":[16.52,10.8204,"jet",1,null,"AN/APQ-94"],"f1":[16.55,7.88,"jet",2,null,"AN/APG-59"],"f11f_1_late":[13.49,9.65,"jet",1,null],"f1m2":[9.5,11.0,"prop",1,null],"f2a-3":[7.833,10.67,"prop",1,null],"f2g-1":[10.31,12.49,"prop",1,null],"f2h-2":[12.4,12.6,"jet",2,null],"f3d_1":[13.84,15.23,"jet",2,null],"f3f-2":[7.09,13.22,"prop",1,null],"f3f-2_galer":[7.09,13.22,"prop",1,null],"f3h-2":[17.95,10.77,"jet",1,null,"AN/APQ-51"],"f4d_1":[13.9,10.2,"jet",1,null,"AN/APQ-50"],"f4f-3":[8.8138,11.582,"prop",1,null],"f4f-4":[8.8138,11.582,"prop",1,null],"f4u-1a":[10.26,12.49,"prop",1,null],"f4u-1c":[10.26,12.49,"prop",1,null],"f4u-1d":[10.26,12.49,"prop",1,null],"f4u-4":[10.33,12.49,"prop",1,null],"f4u-4b":[10.33,12.49,"prop",1,null],"f4u-4b_vmf_214":[10.33,12.49,"prop",1,null],"f4u-6_au-1":[10.52,12.49,"prop",1,null],"f4u-7":[10.52,12.49,"prop",1,null],"f6f-3":[10.312,13.056,"prop",1,null],"f6f-5_france":[10.312,13.056,"prop",1,null],"f6f-5n":[10.312,13.056,"prop",1,null],"f6f-5n_france":[10.312,13.056,"prop",1,null],"f7f1":[13.6271,15.6972,"prop",2,null],"f7f3":[13.6271,15.6972,"prop",2,null],"f8f1":[8.382,10.82,"prop",1,null],"f8f1b":[8.382,10.82,"prop",1,null],"f8f1b_france":[8.382,10.82,"prop",1,null],"f8u-2":[16.52,10.8204,"jet",1,null,"AN/APS-67"],"f9f-2":[11.46,11.58,"jet",1,null],"f9f-5":[11.46,11.58,"jet",1,null],"f9f-8":[12.73,10.52,"jet",1,null],"f_100f_china":[15.8,11.8262,"jet",1,null],"f_102a_greece":[14.77,11.67,"jet",1,null,"MG-10"],"f_102a_late":[14.77,11.67,"jet",1,null],"f_105d_japan_killstreak":[19.6,10.63,"jet",1,null,"AN/ASG-19"],"f_105d_killstreak":[19.6,10.63,"jet",1,null,"AN/ASG-19"],"f_111a":[22.2,19.2,"jet",2,9.7,"AN/APQ-113"],"f_111c_raaf":[22.2,21.4,"jet",2,10.4,"AN/APQ-159"],"f_111f":[22.2,19.2,"jet",2,9.7,"AN/APQ-159"],"f_111f_iaf_killstreak":[22.2,19.2,"jet",2,9.7,"AN/APQ-159"],"f_111f_japan_killstreak":[22.2,19.2,"jet",2,9.7,"AN/APQ-159"],"f_111f_killstreak":[22.2,19.2,"jet",2,9.7,"AN/APQ-159"],"f_117":[19.4,13.2,"jet",2,null],"f_14a_early":[16.7,19.0,"jet",2,11.8,"AN/AWG-9"],"f_14a_iriaf":[16.7,19.0,"jet",2,11.8,"AN/AWG-9"],"f_14b":[16.7,19.0,"jet",2,11.8,"AN/AWG-9"],"f_14d":[16.7,19.0,"jet",2,11.8,"AN/AWG-9"],"f_14d_vf_11":[16.7,19.0,"jet",2,11.8,"AN/AWG-9"],"f_15a":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15a_iaf":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15c_baz_msip":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15c_golden_eagle":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15c_msip2":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15e":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15ex":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15i_raam":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15ia":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15j":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_15j_kai":[19.4,13.06,"jet",2,null,"AN/APG-63"],"f_16a_block_10":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_10_iaf":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_10_netz_mod":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_10_norway":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_britain_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_france_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_germany_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_italy_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_sweden_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_belgium":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_ocu_belgium":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_ocu_thailand":[15.1,9.44,"jet",1,null,"AN/APG-66S"],"f_16a_block_20_mlu":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_20_mlu_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_5_netherlands":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_72v_china":[15.1,9.44,"jet",1,null,"AN/APG-83"],"f_16aj":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16am_block_15_mlu_belgium":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16am_block_20_mlu_netherlands":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16am_block_20_mlu_norway":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16bm_indonesia":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16c_block_40_barak_2":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16c_block_50":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16c_block_50_missile_test":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16c_block_52_aesa":[15.1,9.44,"jet",1,null,"AN/APG-83"],"f_16d_block_40_barak_2":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16d_block_40_barak_2_killstreak":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16i_sufa":[15.1,9.44,"jet",1,null,"AN/APG-68"],"f_16xl":[16.7,10.7,"jet",1,null,"AN/APG-68"],"f_20a":[14.4,8.14,"jet",1,null,"AN/APG-67"],"f_222_2":[21.572,36.0,"prop",4,null],"f_2a":[16.0,11.0,"jet",1,null,"J/APG-2"],"f_2a_adtw":[16.0,11.0,"jet",1,null,"J/APG-2"],"f_2a_killstreak":[16.0,11.0,"jet",1,null,"J/APG-2"],"f_35a":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_finland":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_germany":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_italy":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_japan":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_netherlands":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35a_raaf":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_35i_adir":[15.7,10.8,"jet",1,null,"AN/APG-81"],"f_47n_25_re_china":[10.617,13.0,"prop",1,null],"f_4e_aup_greece":[17.0,11.7,"jet",2,null,"AN/APG-65"],"f_4e_event":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"f_4f_kws_lv_wtd61":[17.0,11.7,"jet",2,null,"AN/APG-65"],"f_6c_pakistan":[12.54,9.0,"jet",2,null],"f_86em_greece":[11.42,11.97,"jet",1,null],"fa_18a":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18a_hug_2_raaf":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18a_raaf":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18c_early":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18c_late":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18c_late_switzerland":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18c_mlu_2_finland":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18c_switzerland":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18d_late":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18d_late_malaysia":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fa_18e_block_2":[18.35,13.68,"jet",2,null,"AN/APG-79"],"fa_18f_block_2_raaf":[18.35,13.68,"jet",2,null,"AN/APG-79"],"fairey_3f_mk3b":[10.5,19.94,"prop",1,null],"fc_20_bis":[12.18,16.0,"prop",2,null],"ffa_p16":[14.33,11.15,"jet",1,null],"fiat_g50_seria7as":[8.03,10.99,"prop",1,null],"fiat_g50_seria7as_italy":[8.03,10.99,"prop",1,null],"fiat_g91_ps":[10.415,8.558,"jet",1,null],"fiat_g91_r1":[10.415,8.558,"jet",1,null],"fiat_g91_r3":[10.415,8.558,"jet",1,null],"fiat_g91_r4":[10.415,8.558,"jet",1,null],"fiat_g91_r4_german":[10.415,8.558,"jet",1,null],"fiat_g91_y":[11.0,9.01,"jet",2,null],"fiat_g91_ys":[11.0,9.01,"jet",2,null],"firebrand_tf4":[11.91,15.62,"prop",1,null],"firefly_mk1":[11.46,13.57,"prop",1,null],"firefly_mk1_thailand":[11.46,13.57,"prop",1,null],"firefly_mk4_netherlands":[11.46,13.57,"prop",1,null],"firefly_mk5":[11.46,13.57,"prop",1,null],"fj_4b":[11.07,11.92,"jet",1,null],"fj_4b_agm_12b":[11.07,11.92,"jet",1,null],"fokker_g1a":[11.5,17.16,"prop",2,null],"fr_1_fireball":[8.382,12.0,"prop",2,null],"fulmar_mk2":[12.29,14.02,"prop",1,null],"fw-189a-1":[12.025,18.4,"prop",2,null],"fw-190a-5_cannons":[8.95,10.506,"prop",1,null],"fw-190a-5_cannons_tutorial":[8.95,10.506,"prop",1,null],"fw-190a-5_u2":[8.95,10.506,"prop",1,null],"fw-190a-8":[8.95,10.506,"prop",1,null],"fw-190d-12":[10.2,10.506,"prop",1,null],"fw-190d-13":[10.2,10.506,"prop",1,null],"fw-190d-9":[10.2,10.506,"prop",1,null],"fw-190f-8":[8.95,10.506,"prop",1,null],"fw_189c_0":[12.025,18.4,"prop",2,null],"fw_190a_8_mistel":[8.95,10.506,"prop",1,null],"fw_190f_8_hungary":[8.95,10.506,"prop",1,null],"fw_200c_1":[23.85,32.84,"prop",4,null],"g4m1":[19.97,24.88,"prop",2,null],"g5n1":[31.015,42.0,"prop",4,null],"g5n2":[31.015,42.0,"prop",4,null],"g8n1":[22.935,32.54,"prop",4,null],"g_55_serie1":[9.372,11.85,"prop",1,null],"g_55_serie1_ss0":[9.372,11.85,"prop",1,null],"g_55s":[9.372,11.85,"prop",1,null],"g_56":[9.372,11.85,"prop",1,null],"g_lynx":[16.0,4.5,"heli",2,null],"h145m":[16.0,4.0,"heli",2,null],"h6k4":[24.4,40.0,"prop",4,null],"h8k2":[28.118,38.0,"prop",4,null],"h8k3":[28.118,38.0,"prop",4,null],"h_34":[17.51,3.2,"heli",1,null],"h_34_france":[17.51,3.2,"heli",1,null],"h_34_killstreak":[17.51,3.2,"heli",1,null],"halifax_mk3":[21.82,31.75,"prop",4,null],"harrier_frs1":[14.3,7.7,"jet",1,null,"Ferranti Blue Fox"],"harrier_frs1_early":[14.3,7.7,"jet",1,null,"Ferranti Blue Fox"],"harrier_gr1":[14.3,7.7,"jet",1,null],"harrier_gr3":[14.3,7.7,"jet",1,null],"harrier_gr7":[14.36,9.25,"jet",1,null],"harrier_t10":[15.8,9.25,"jet",1,null],"hawk_200":[11.35,9.94,"jet",1,null],"hawk_200_rda":[11.35,9.94,"jet",1,null,"AN/APG-66"],"hawk_209_indonesia":[11.35,9.94,"jet",1,null,"AN/APG-66"],"hawk_iii":[7.14,12.76,"prop",1,null],"hawk_t1a":[11.9,9.4,"jet",1,null],"hawk_t1a_early":[11.9,9.4,"jet",1,null],"he-111h-16_winter":[16.4,22.6,"prop",2,null],"he-111h-2":[16.4,22.6,"prop",2,null],"he-111h-6":[16.4,22.6,"prop",2,null],"he-177a-3":[20.4,31.44,"prop",2,null],"he-177a-5":[20.4,31.44,"prop",2,null],"he51b_2w":[8.438,13.75,"prop",1,null],"he51c1":[8.438,13.75,"prop",1,null],"he51c1_late":[8.438,13.75,"prop",1,null],"he_115a_2_sweden":[17.3,22.2,"prop",2,null],"he_115c_1":[17.3,22.2,"prop",2,null],"hellcat_fmk1":[10.312,13.056,"prop",1,null],"hkp2":[16.0,4.0,"heli",1,null],"hkp3c":[15.0,3.2,"heli",1,null],"hkp9a_cb2":[16.0,4.0,"heli",2,null],"hkp9a_cb3_fc":[16.0,4.0,"heli",2,null],"hornet_mk1":[12.0,13.7,"prop",2,null],"hornet_mk3":[12.0,13.7,"prop",2,null],"hp52_hampden_mk1_late":[16.25,21.1328,"prop",2,null],"hp52_hampden_tbmk1":[16.25,21.1328,"prop",2,null],"hp52_hampden_tbmk1_ussr_utk1":[16.25,21.1328,"prop",2,null],"hp_12":[19.158,30.0,"prop",2,null],"hs-123a-1":[8.66,12.961,"prop",1,null],"hs-123a-1_china":[8.66,12.961,"prop",1,null],"hs-129b-2":[9.84,14.2,"prop",2,null],"hs-129b-2_romania":[9.84,14.2,"prop",2,null],"hs-129b-2_romania_italy":[9.84,14.2,"prop",2,null],"hudson_mk_v":[13.51,19.96,"prop",2,null],"hudson_mk_v_gear_test":[13.51,19.96,"prop",2,null],"hunter_f58_switzerland":[12.8,10.26,"jet",1,null],"hunter_f58a_1971_switzerland":[12.8,10.26,"jet",1,null],"hunter_f6":[12.8,10.26,"jet",1,null],"hunter_f9":[12.8,10.26,"jet",1,null],"hunter_f9_rhodesia":[12.8,10.26,"jet",1,null],"hurricane_mk4":[9.58,12.192,"prop",1,null],"hurricanemkii":[9.58,12.192,"prop",1,null],"hurricanemkii_ussr":[9.58,12.192,"prop",1,null],"i-153_m62":[6.175,12.24,"prop",1,null],"i-153_m62_china":[6.175,12.24,"prop",1,null],"i-153_m62_zhukovskiy":[6.175,12.24,"prop",1,null],"i-153p":[6.175,12.24,"prop",1,null],"i-15_1934":[6.1,9.75,"prop",1,null],"i-15_1935":[6.1,9.75,"prop",1,null],"i-15_1935_moscow":[6.1,9.75,"prop",1,null],"i-15bis":[6.275,12.36,"prop",1,null],"i-15bis_china":[6.275,12.36,"prop",1,null],"i-15bis_krasnolutsky":[6.275,12.36,"prop",1,null],"i-16_type10":[6.074,9.004,"prop",1,null],"i-16_type10_china":[6.074,9.004,"prop",1,null],"i-16_type17":[6.074,9.004,"prop",1,null],"i-16_type17_china":[6.074,9.004,"prop",1,null],"i-16_type18":[6.074,9.004,"prop",1,null],"i-16_type24":[6.13,9.004,"prop",1,null],"i-16_type27":[6.074,9.004,"prop",1,null],"i-16_type28":[6.13,9.004,"prop",1,null],"i_180":[6.88,10.09,"prop",1,null],"i_180_event01":[6.88,10.09,"prop",1,null],"i_180_event02":[6.88,10.09,"prop",1,null],"i_180_event04":[6.88,10.09,"prop",1,null],"i_185_m71":[8.1,9.8,"prop",1,null],"i_185_m71_standard":[8.05,9.8,"prop",1,null],"i_185_m82":[8.1,9.8,"prop",1,null],"ia_58a_pucara":[13.9,14.5,"prop",5,null],"iar_316b":[16.0,4.0,"heli",1,null],"iar_81c":[8.97,11.0,"prop",1,null],"iar_81c_db_605":[9.0,11.0,"prop",1,null],"iar_93b":[13.23,9.35,"jet",2,null],"il-10":[11.12,13.4,"prop",1,null],"il-10_1946":[11.12,13.4,"prop",1,null],"il-10_1946_china":[11.12,13.4,"prop",1,null],"il-10_1946_hungary":[11.12,13.4,"prop",1,null],"il-2i":[11.45,14.6,"prop",1,null],"il-2m":[11.65,14.6,"prop",1,null],"il-2m_mstitel":[11.65,14.6,"prop",1,null],"il-4":[14.79,21.44,"prop",2,null],"il_28":[17.65,21.45,"jet",4,null],"il_28_china":[17.65,21.45,"jet",4,null],"il_28_china_killstreak":[17.65,21.45,"jet",4,null],"il_28_german":[17.65,21.45,"jet",4,null],"il_28_hungary":[17.65,21.45,"jet",4,null],"il_28_killstreak":[17.65,21.45,"jet",4,null],"il_28sh":[17.65,21.45,"jet",4,null],"il_2_1941":[11.45,14.6,"prop",1,null],"il_2_1942":[11.45,14.6,"prop",1,null],"il_2_1942_luftwaffe":[11.45,14.6,"prop",1,null],"il_2_37_1943":[11.45,14.6,"prop",1,null],"il_2_m82":[11.45,14.6,"prop",1,null],"il_2m_1943":[11.45,14.6,"prop",1,null],"il_8_1944":[12.5,14.6,"prop",1,null],"intruder_mk_1":[14.32,18.694,"prop",2,null],"itp_m1":[9.2,10.0,"prop",1,null],"j1n1_mod11_early":[12.3,17.0,"prop",2,null],"j2m2":[9.895,10.8,"prop",1,null],"j2m3":[9.895,10.8,"prop",1,null],"j2m4_kai":[10.08,10.8,"prop",1,null],"j2m5":[9.895,10.8,"prop",1,null],"j2m5_30mm":[9.895,10.8,"prop",1,null],"j6k1":[10.118,12.5,"prop",1,null],"j7w1":[9.76,11.1,"prop",1,null],"j_10a":[14.6,9.2,"jet",1,null,"Type 1473"],"j_10a_killstreak":[14.6,9.2,"jet",1,null,"Type 1473"],"j_10c":[14.6,9.2,"jet",1,null,"KLJ-10A"],"j_11":[21.93,14.7,"jet",2,null,"N001"],"j_11a":[21.93,14.7,"jet",2,null,"N001"],"j_11b":[21.93,14.7,"jet",2,null,"Type 1493"],"j_15":[21.93,14.7,"jet",2,null,"Type 1493"],"j_15t":[21.93,14.7,"jet",2,null,"KLJ-10A"],"j_16":[21.93,14.7,"jet",2,null,"KLJ-16"],"j_22m1a":[13.23,9.35,"jet",2,null],"j_35":[18.0,12.5,"jet",2,null,"KLJ-35"],"j_7_mk2":[14.1,7.15,"jet",1,null],"j_7d":[14.1,7.15,"jet",1,null,"JL-7A"],"j_7e":[14.1,8.32,"jet",1,null],"j_8b":[14.1,9.3,"jet",2,null,"Type 208A"],"j_8f":[14.1,9.3,"jet",2,null,"Type 1492"],"jaguar_a":[16.95,8.69,"jet",2,null],"jaguar_a_germany_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_iaf_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_italy_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_japan_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_sweden_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_uk_killstreak":[16.95,8.69,"jet",2,null],"jaguar_a_usa_killstreak":[16.95,8.69,"jet",2,null],"jaguar_e":[17.53,8.69,"jet",2,null],"jaguar_gr1":[16.95,8.69,"jet",2,null],"jaguar_gr1a":[16.95,8.69,"jet",2,null],"jaguar_is":[16.95,8.69,"jet",2,null],"jf_17":[14.3,9.45,"jet",1,null,"KLJ-7"],"jh_7":[21.03,12.71,"jet",2,null,"JL-10A"],"jh_7a":[21.03,12.71,"jet",2,null,"JL-10A"],"jh_7a2":[21.03,12.71,"jet",2,null,"JL-10A"],"jh_7a_killstreak":[21.03,12.71,"jet",2,null,"JL-10A"],"jh_7a_prototype":[21.03,12.71,"jet",2,null,"JL-10A"],"ju-188a-2":[14.958,22.0,"prop",2,null],"ju-288c":[18.13,23.0,"prop",2,null],"ju-87b-2":[10.83,13.8,"prop",1,null],"ju-87d-3":[10.83,13.8,"prop",1,null],"ju-87d-3_italy":[10.83,13.8,"prop",1,null],"ju-87d-5":[10.83,14.98,"prop",1,null],"ju-87r-2":[10.83,13.8,"prop",1,null],"ju-87r-2_italy":[10.83,13.8,"prop",1,null],"ju-87r-2_snake":[10.83,13.8,"prop",1,null],"ju-88a-1":[14.359,18.25,"prop",2,null],"ju-88a-4":[14.359,18.25,"prop",2,null],"ju-88a-4_finland":[14.359,18.25,"prop",2,null],"ju-88c-6":[14.359,18.25,"prop",2,null],"ka_29":[14.2,5.2,"heli",2,null],"ka_50":[14.2,7.3,"heli",2,null],"ka_52":[14.2,7.3,"heli",2,null,"RN-01 Arbalet"],"kfir_c10_colombia":[15.01,8.22,"jet",1,null,"ELTA EL/M-2052"],"kfir_c2":[15.01,8.22,"jet",1,null],"kfir_c7":[15.01,8.22,"jet",1,null],"kfir_canard":[15.01,8.22,"jet",1,null],"ki-45_hei":[10.6,15.07,"prop",2,null],"ki-45_hei_tei":[10.6,15.07,"prop",2,null],"ki-45_hei_tei_china":[10.6,15.07,"prop",2,null],"ki-45_otsu":[10.6,15.07,"prop",2,null],"ki-45_tei":[10.6,15.07,"prop",2,null],"ki-49_1":[16.808,20.0,"prop",2,null],"ki-49_2a":[16.808,20.0,"prop",2,null],"ki-49_2b":[16.808,20.0,"prop",2,null],"ki-49_2b_late":[16.808,20.0,"prop",2,null],"ki-83":[12.5,15.7,"prop",2,null],"ki_100_2":[8.74,12.0,"prop",1,null],"ki_100_early":[8.74,12.0,"prop",1,null],"ki_21_1hei":[16.0,22.5,"prop",2,null],"ki_21_1ko":[16.0,22.5,"prop",2,null],"ki_32":[11.64,15.0,"prop",1,null],"ki_43_2":[8.92,10.84,"prop",1,null],"ki_43_3_otsu":[8.92,10.84,"prop",1,null],"ki_44_2_hei":[8.85,9.45,"prop",1,null],"ki_44_2_hei_china":[8.85,9.45,"prop",1,null],"ki_44_2_otsu":[8.85,9.45,"prop",1,null],"ki_48_2_otsu":[12.75,17.45,"prop",2,null],"ki_48_2_otsu_event":[12.75,17.45,"prop",2,null],"ki_61_1a_hei":[8.74,12.0,"prop",1,null],"ki_61_1a_hei_ep":[8.74,12.0,"prop",1,null],"ki_61_1a_otsu":[8.74,12.0,"prop",1,null],"ki_61_1a_otsu_china":[8.74,12.0,"prop",1,null],"ki_61_1a_tei":[8.74,12.0,"prop",1,null],"ki_61_2_early":[8.74,12.0,"prop",1,null],"ki_67_1_ko":[18.7,22.5,"prop",2,null],"ki_67_1_otsu":[18.7,22.5,"prop",2,null],"ki_84_hei":[9.74,11.238,"prop",1,null],"ki_84_ko":[9.74,11.238,"prop",1,null],"ki_84_ko_china":[9.74,11.238,"prop",1,null],"ki_84_otsu":[9.74,11.238,"prop",1,null],"ki_87":[11.3,13.423,"prop",1,null],"ki_93_1_ko":[14.215,19.0,"prop",2,null],"ki_94_2":[12.0,14.0,"prop",1,null],"kitsuka":[9.25,10.0,"jet",4,null],"kor_1":[8.875,11.0,"prop",1,null],"kor_2":[10.5,12.0,"prop",1,null],"l_39za":[12.13,9.12,"jet",1,null],"l_39za_art_thailand":[12.13,9.12,"jet",1,null],"la-5_type37_early":[8.81,9.8,"prop",1,null],"la-5_type39":[8.81,9.8,"prop",1,null],"la-5fn":[8.81,9.8,"prop",1,null],"la-7":[8.81,9.8,"prop",1,null],"la-7_3_china_plaaf":[8.81,9.8,"prop",1,null],"la-7_dolgushin":[8.81,9.8,"prop",1,null],"la-7b-20":[8.81,9.8,"prop",1,null],"lagg-3-11":[8.844,9.8,"prop",1,null],"lagg-3-23":[8.844,9.8,"prop",1,null],"lagg-3-29":[8.81,9.8,"prop",1,null],"lagg-3-35":[8.844,9.8,"prop",1,null],"lagg-3-66":[8.844,9.8,"prop",1,null],"lagg-i-301":[8.844,9.8,"prop",1,null],"lagg_gu-37":[8.81,9.8,"prop",1,null],"lancaster_mk1":[21.1836,31.0896,"prop",4,null],"lancaster_mk3":[21.1836,31.0896,"prop",4,null],"lancaster_mr7_france":[21.1836,31.0896,"prop",4,null],"late_298d":[12.56,15.5,"prop",1,null],"leo_451_early":[17.17,22.52,"prop",2,null],"leo_451_late":[17.17,22.52,"prop",2,null],"lightning_f53":[16.84,10.62,"jet",2,null,"AI Mk.23"],"lincoln_b1":[23.865,36.576,"prop",4,null],"lincoln_b2":[23.865,36.576,"prop",4,null],"loire_130":[11.3,16.0,"prop",1,null],"lynx_ah_mk1":[16.0,4.5,"heli",2,null],"m_346fa":[11.5,10.1,"jet",2,null,"GRIFO 346"],"martin_139wc":[13.63,21.5,"prop",2,null],"marut_mk1":[15.9,9.0,"jet",2,null],"maryland_mk1":[14.224,18.694,"prop",2,null],"maryland_mk1_france":[14.224,18.694,"prop",2,null],"mb_162":[22.16,28.4,"prop",4,null],"mb_174_a3":[12.23,17.92,"prop",2,null],"mb_175t":[12.05,17.96,"prop",2,null],"mb_326b":[10.65,10.56,"jet",1,null],"mb_326k":[10.67,10.85,"jet",1,null],"mbr-2":[13.5,18.8,"prop",1,null],"md_450b_barougan":[9.56,12.29,"jet",1,null],"md_450b_ouragan":[9.56,12.29,"jet",1,null],"md_450b_ouragan_iaf":[9.56,12.29,"jet",1,null],"md_450b_ouragan_iaf_29":[9.56,12.29,"jet",1,null],"md_452_mystere_2c_preproduction":[12.243,11.33,"jet",1,null],"md_454_mystere_4a":[12.9,10.514,"jet",1,null],"md_454_mystere_4a_iaf":[12.9,10.514,"jet",1,null],"md_460":[13.9,10.514,"jet",1,null],"md_460_saar":[14.6,10.514,"jet",1,null],"md_460_sambad":[13.9,10.514,"jet",1,null],"md_460_usa":[13.9,10.514,"jet",1,null],"md_460_yt_cup_2019":[13.9,10.514,"jet",1,null],"md_500_tow_late":[16.0,4.0,"heli",1,null],"me-262a-1a":[10.58,12.5,"jet",2,null],"me-262a-1a_early":[10.58,12.5,"jet",2,null],"me-262a-2a":[10.58,12.5,"jet",2,null],"me-410a-1":[12.15,16.4,"prop",2,null],"me-410a-1_u2":[12.15,16.4,"prop",2,null],"me-410b-1":[12.15,16.4,"prop",2,null],"me-410b-1_u2":[12.15,16.4,"prop",2,null],"me_210_v22_japan":[12.35,16.4,"prop",2,null],"me_210a_1":[12.15,16.4,"prop",2,null],"me_210ca_1_40_mm_hungary":[12.15,16.4,"prop",2,null],"me_210ca_1_hungary":[12.15,16.4,"prop",2,null],"me_264":[20.9,39.0,"prop",10,null],"meteor_fmk3":[12.62,13.11,"jet",2,null],"meteor_fmk3_navy":[12.62,13.11,"jet",2,null],"meteor_fmk4_lw":[12.62,13.11,"jet",2,null],"meteor_fmk4_sw":[12.62,11.23,"jet",2,null],"meteor_fmk8":[12.62,11.23,"jet",2,null],"meteor_fmk8_belgium":[12.62,11.23,"jet",2,null],"meteor_fmk8_iaf":[12.62,11.23,"jet",2,null],"meteor_fmk8_reaper":[12.62,11.23,"jet",2,null],"meteor_frmk9_iaf":[12.62,11.23,"jet",2,null],"mh_60l_dap":[16.0,5.8,"heli",2,null],"mi_24a":[17.51,6.4,"heli",2,null],"mi_24d":[17.51,6.4,"heli",2,null],"mi_24d_german":[17.51,6.4,"heli",2,null],"mi_24d_hungary":[17.51,6.4,"heli",2,null],"mi_24p":[17.51,6.4,"heli",2,null],"mi_24p_german":[17.51,6.4,"heli",2,null],"mi_24p_german_hfs80":[17.51,6.4,"heli",2,null],"mi_24p_hungary":[17.51,6.4,"heli",2,null],"mi_24v":[17.51,6.4,"heli",2,null],"mi_24v_hungary":[17.51,6.4,"heli",2,null],"mi_28a_sweden":[17.51,4.86,"heli",2,null],"mi_28n":[17.51,4.86,"heli",2,null],"mi_28n_killstreak":[17.51,4.86,"heli",2,null],"mi_28nm":[17.51,4.86,"heli",2,null,"N-025"],"mi_35m":[17.51,6.4,"heli",2,null],"mi_35m_killstreak":[17.51,6.4,"heli",2,null],"mi_35m_pakistan":[17.51,6.4,"heli",2,null],"mi_35p":[17.51,6.4,"heli",2,null],"mi_35p_indonesia":[17.51,6.4,"heli",2,null],"mi_4av":[17.51,3.2,"heli",1,null],"mi_4av_killstreak":[17.51,3.2,"heli",1,null],"mi_8amtsh":[18.3,6.4,"heli",2,null],"mi_8amtsh_vn":[18.3,6.4,"heli",2,null],"mi_8tb":[18.3,6.4,"heli",2,null],"mi_8tv":[18.3,6.4,"heli",2,null],"mig-15":[10.1,10.08,"jet",1,null],"mig-15_ns23":[10.1,10.08,"jet",1,null],"mig-15bis_ish":[10.1,10.08,"jet",1,null],"mig-15bis_nr23_china":[10.1,10.08,"jet",1,null],"mig-15bis_nr23_german":[10.1,10.08,"jet",1,null],"mig-15bis_nr23_hungary":[10.1,10.08,"jet",1,null],"mig-15bis_ns23":[10.1,10.08,"jet",1,null],"mig-15bis_ns23_china":[10.1,10.08,"jet",1,null],"mig-17":[11.264,9.6,"jet",1,null],"mig-17_china":[11.264,9.6,"jet",1,null],"mig-17_cuba":[11.264,9.6,"jet",1,null],"mig-17_f5":[11.264,9.6,"jet",1,null],"mig-17pf_hungary":[11.264,9.6,"jet",1,null,"RP-5 TA"],"mig-19j_6a":[13.02,9.0,"jet",2,null,"RP-5 TA"],"mig-19pt":[13.02,9.0,"jet",2,null,"RP-5 TA"],"mig-19s":[12.54,9.0,"jet",2,null],"mig-21_bis":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_bis_lazur":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_bis_sau":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_bis_sau_hungary":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_bison":[14.1,7.15,"jet",1,null],"mig-21_f13":[14.1,7.15,"jet",1,null],"mig-21_mf":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_mf_hungary":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_pfm":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_s":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_smt":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-21_sps_k":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig_21_2000_iaf":[14.1,7.15,"jet",1,null,"ELTA EL/M-2032"],"mig_21_bis_finland":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig_23bn":[16.7,14.0,"jet",1,7.8],"mig_23m":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_23mf_germany":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_23mf_hungary":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_23ml":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_23mla":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_23mld":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"mig_27k":[16.7,14.0,"jet",1,7.8],"mig_27m":[16.7,14.0,"jet",1,7.8],"mig_29_9_12":[15.1,11.36,"jet",2,null,"N019"],"mig_29_9_12_germany":[15.1,11.36,"jet",2,null,"N019"],"mig_29_9_12_sniper":[15.1,11.36,"jet",2,null,"N019"],"mig_29_9_12b_hungary":[15.1,11.36,"jet",2,null,"N019"],"mig_29_9_12g":[15.1,11.36,"jet",2,null,"N019"],"mig_29_9_13":[15.1,11.36,"jet",2,null,"N019"],"mig_29k_india":[15.1,11.9,"jet",2,null,"N010"],"mig_29kr_9_41r":[15.1,11.9,"jet",2,null,"N010"],"mig_29m2_egypt":[15.1,11.9,"jet",2,null,"N010"],"mig_29m_9_15":[15.1,11.36,"jet",2,null,"N010"],"mig_29n":[15.1,11.36,"jet",2,null,"N019"],"mig_29smt_9_19":[15.1,11.36,"jet",2,null,"N010"],"mig_29smt_9_19_killstreak":[15.1,11.36,"jet",2,null,"N010"],"mig_35":[15.1,11.9,"jet",2,null,"N010A"],"mirage_2000_5eg_mk2_greece":[15.3,9.0,"jet",1,null,"Thales RDY"],"mirage_2000_5f":[15.3,9.0,"jet",1,null,"Thales RDY"],"mirage_2000_9ead_uae":[15.3,9.0,"jet",1,null,"Thales RDY"],"mirage_2000c_s4":[15.3,9.0,"jet",1,null,"Thomson-CSF RDI"],"mirage_2000c_s5":[15.3,9.0,"jet",1,null,"Thomson-CSF RDI"],"mirage_2000d_r1":[15.3,9.0,"jet",1,null],"mirage_2000d_rmv":[15.3,9.0,"jet",1,null],"mirage_3c":[14.77,8.22,"jet",2,null,"Cyrano Ibis"],"mirage_3cj":[14.77,8.22,"jet",2,null,"Cyrano Ibis"],"mirage_3e":[14.77,8.22,"jet",2,null,"Cyrano Ibis"],"mirage_3s_c70_switzerland":[14.77,8.22,"jet",4,null,"TARAN 18"],"mirage_4000":[18.7,12.0,"jet",2,null,"Thomson-CSF RDI"],"mirage_5ba":[15.01,8.22,"jet",1,null],"mirage_5f":[15.01,8.22,"jet",1,null],"mirage_f1c":[15.25,8.4,"jet",1,null,"Cyrano-IV"],"mirage_f1c_200":[15.25,8.4,"jet",1,null,"Cyrano-IV"],"mirage_f1cg_greece":[15.25,8.4,"jet",1,null,"Cyrano-IV"],"mirage_f1ct":[15.25,8.4,"jet",1,null,"Cyrano-IV"],"mirage_milan":[15.01,8.22,"jet",1,null],"mosquito_b_mk16":[12.44,16.51,"prop",2,null],"mosquito_fb_mk26_china":[12.44,16.51,"prop",2,null],"mosquito_fb_mk6":[12.44,16.51,"prop",2,null],"mosquito_fb_mk6_ash_norway":[12.44,16.51,"prop",2,null],"mosquito_fb_mk6_norway":[12.44,16.51,"prop",2,null],"mosquito_tr_mk33":[12.44,16.51,"prop",2,null],"n1k1_ja":[8.89,11.99,"prop",1,null],"n1k1_kyuofu":[10.589,11.99,"prop",1,null],"n1k2_j":[9.29,11.99,"prop",1,null],"n1k2_jko":[9.29,11.99,"prop",1,null],"nc_223_3":[21.81,33.6,"prop",4,null],"nesher":[15.01,8.22,"jet",1,null],"nf_5a_netherlands":[14.48,7.67,"jet",2,null],"nt_a_10a_early":[10.8,17.5,"jet",2,null],"nt_a_6e_tram":[16.688,16.1544,"jet",2,null],"nt_a_7e":[14.06,11.8049,"jet",1,null],"nt_b_52h":[48.0,56.0,"jet",8,null],"nt_f_4e":[17.0,11.7,"jet",2,null,"AN/APQ-120"],"nt_mig_23mld":[16.7,14.0,"jet",1,7.8,"Sapphire-23"],"nt_su_24m":[22.67,17.64,"jet",2,10.4],"nt_su_25t":[14.16,14.36,"jet",2,null],"nt_tu_95m":[46.17,50.04,"prop",4,null],"o3u_1":[8.42,10.52,"prop",1,null],"oh_58d":[10.48,4.0,"heli",1,null],"oh_58d_china":[10.48,4.0,"heli",1,null],"os2u_1":[10.31,10.94,"prop",1,null],"os2u_1_naval":[10.31,10.94,"prop",1,null],"os2u_3":[10.31,10.94,"prop",1,null],"p-26a_33":[7.19,8.525,"prop",1,null],"p-26a_34":[7.19,8.525,"prop",1,null],"p-26a_34_m2":[7.19,8.525,"prop",1,null],"p-26a_35":[7.19,8.525,"prop",1,null],"p-26b_35":[7.19,8.525,"prop",1,null],"p-38g":[11.56,15.8496,"prop",2,null],"p-38g_metal":[11.56,15.8496,"prop",2,null],"p-38j":[11.56,15.8496,"prop",2,null],"p-38j_marge":[11.56,15.8496,"prop",2,null],"p-38l":[11.56,15.8496,"prop",2,null],"p-38l_1_china_rocaf":[11.56,15.8496,"prop",2,null],"p-39k_1":[9.194,10.36,"prop",1,null],"p-39n":[9.194,10.36,"prop",1,null],"p-39q_15":[9.194,10.36,"prop",1,null],"p-39q_25_france":[9.194,10.36,"prop",1,null],"p-39q_5":[9.194,10.36,"prop",1,null],"p-400":[9.194,10.36,"prop",1,null],"p-40c":[9.68,11.3665,"prop",1,null],"p-40c_china":[9.68,11.3665,"prop",1,null],"p-40e":[9.665,11.3665,"prop",1,null],"p-40e_china":[9.665,11.3665,"prop",1,null],"p-40e_td":[9.665,11.3665,"prop",1,null],"p-40e_ussr":[9.665,11.3665,"prop",1,null],"p-40f-5_france_ep":[10.153,11.3665,"prop",1,null],"p-40f_10":[10.153,11.3665,"prop",1,null],"p-47d":[10.617,12.444,"prop",1,null],"p-47d-28":[10.617,12.444,"prop",1,null],"p-47d_16_re":[10.99,12.444,"prop",1,null],"p-47d_22_re":[10.99,12.444,"prop",1,null],"p-47d_22_re_france":[10.99,12.444,"prop",1,null],"p-47d_23_ra_china_rocaf":[10.99,12.444,"prop",1,null],"p-47d_23_re":[10.99,12.444,"prop",1,null],"p-47d_30_china":[10.617,12.444,"prop",1,null],"p-47d_30_italy":[10.617,12.444,"prop",1,null],"p-47d_ussr":[10.617,12.444,"prop",1,null],"p-47m-1-re":[10.617,12.444,"prop",1,null],"p-47m-1-re_boxted":[10.617,12.444,"prop",1,null],"p-47n-15":[10.617,13.0,"prop",1,null],"p-51_a-36":[9.796,11.29,"prop",1,null],"p-51a_tl":[9.82067,11.285,"prop",1,null],"p-51b_7_sweden":[9.838,11.286,"prop",1,null],"p-51c-10-nt":[9.838,11.286,"prop",1,null],"p-51c-11-nt_china":[9.838,11.286,"prop",1,null],"p-51d-10":[9.838,11.286,"prop",1,null],"p-51d-20-na":[9.838,11.286,"prop",1,null],"p-51d-20-na_iaf":[9.838,11.286,"prop",1,null],"p-51d-20-na_j26":[9.838,11.286,"prop",1,null],"p-51d-20_china":[9.838,11.286,"prop",1,null],"p-51d-30_usaaf_korea":[9.838,11.286,"prop",1,null],"p-51d-5":[9.838,11.286,"prop",1,null],"p-51h-5_na":[10.16,11.286,"prop",1,null],"p-51k":[9.838,11.286,"prop",1,null],"p-61a_1":[14.9,20.11,"prop",2,null],"p-61c_1":[14.9,20.11,"prop",2,null],"p-63a-10":[10.028,11.683,"prop",1,null],"p-63a-10_ussr":[10.028,11.683,"prop",1,null],"p-63a-5":[10.028,11.683,"prop",1,null],"p-63a-5_ussr":[10.028,11.683,"prop",1,null],"p-63c-5":[10.028,11.683,"prop",1,null],"p-63c-5_france":[10.028,11.683,"prop",1,null],"p-63c-5_kingcobra_animal_version":[10.028,11.683,"prop",1,null],"p-63c-5_ussr":[10.028,11.683,"prop",1,null],"p1y1_mod11":[15.0,20.0,"prop",2,null],"p1y1_mod11_china":[15.0,20.0,"prop",2,null],"p_108b_serie1":[22.92,32.0,"prop",4,null],"p_108b_serie2":[22.92,32.0,"prop",4,null],"pb4y-2":[22.733,33.528,"prop",4,null],"pb4y-2_china":[22.733,33.528,"prop",4,null],"pb4y-2_france":[22.733,33.528,"prop",4,null],"pbj_1h":[15.636,20.604,"prop",2,null],"pbj_1j":[16.368,20.604,"prop",2,null],"pbj_1j_1":[16.368,20.604,"prop",2,null],"pbm_1":[23.4,35.9664,"prop",2,null],"pbm_3":[24.0,35.9664,"prop",2,null],"pbm_5a":[24.0,35.9664,"prop",2,null],"pby-5":[19.4824,31.72,"prop",2,null],"pby-5a":[19.4824,31.72,"prop",2,null],"pby-5a_late_france":[19.4824,31.72,"prop",2,null],"pby-5a_raf":[19.4824,31.72,"prop",2,null],"pby-5a_ussr":[19.4824,31.72,"prop",2,null],"pe-2-1":[12.241,17.15,"prop",2,null],"pe-2-110":[12.241,17.15,"prop",2,null],"pe-2-205":[12.241,17.15,"prop",2,null],"pe-2-31":[12.241,17.15,"prop",2,null],"pe-2-359":[12.241,17.15,"prop",2,null],"pe-2-359_china":[12.241,17.15,"prop",2,null],"pe-2-83":[12.241,17.15,"prop",2,null],"pe-3":[12.241,17.15,"prop",2,null],"pe-3_bis":[12.241,17.15,"prop",2,null],"pe-3_early":[12.241,17.15,"prop",2,null],"pe-8_m82":[23.05,39.139,"prop",4,null],"po-2":[8.17,11.4,"prop",1,null],"po-2_test":[8.17,11.4,"prop",1,null],"po-2m":[8.17,11.4,"prop",1,null],"po_2op_event":[6.1,9.75,"prop",1,null],"potez_631":[11.07,16.0,"prop",2,null],"potez_633":[11.07,16.0,"prop",2,null],"pv_2":[17.31,22.86,"prop",2,null],"pv_2d":[17.31,22.86,"prop",2,null],"pyorremyrsky":[9.13,10.38,"prop",1,null],"q_5_early":[15.415,9.68,"jet",2,null],"q_5a":[15.415,9.68,"jet",2,null],"q_5d":[15.415,9.68,"jet",2,null],"q_5l":[15.415,9.68,"jet",2,null],"quing_6":[23.0,33.0,"prop",2,null],"r2y2_kai":[12.16,14.0,"jet",2,null],"r2y2_v1":[12.16,14.0,"jet",2,null],"r2y2_v2":[12.16,14.0,"jet",2,null],"rafale_c_f3":[15.3,10.1,"jet",2,null,"Thales RBE2 AESA"],"rafale_eg_greece":[15.3,10.1,"jet",2,null,"Thales RBE2 AESA"],"rafale_m_f3r":[15.3,10.1,"jet",2,null,"Thales RBE2 AESA"],"rah_66":[13.3,3.5,"heli",2,null,"AN/APG-78"],"re_2000_ga":[7.99,11.0,"prop",1,null],"re_2000_ga_ep":[7.99,11.0,"prop",1,null],"re_2001_cb":[7.99,11.0,"prop",1,null],"re_2001_cn":[7.99,11.0,"prop",1,null],"re_2002_early":[7.99,11.0,"prop",1,null],"re_2005_serie0":[8.73,11.0,"prop",1,null],"re_2005_vdm":[8.73,11.0,"prop",1,null],"ro_57_quadriarma":[8.83,12.5,"prop",2,null],"s_199":[9.16,9.86,"prop",1,null],"s_81_ar125":[17.875,24.0,"prop",3,null],"sa_313b":[16.0,4.0,"heli",1,null],"sa_313b_france":[16.0,4.0,"heli",1,null],"sa_316b":[16.0,4.0,"heli",1,null],"sa_341f":[16.0,4.0,"heli",1,null],"sa_342l_china":[16.0,4.0,"heli",1,null],"sa_342m":[16.0,4.0,"heli",1,null],"saab_105g":[10.8,9.5,"jet",2,null],"saab_105oe":[10.8,9.5,"jet",2,null],"saab_a21a_3":[10.45,11.6,"prop",1,null],"saab_a21rb":[10.45,11.6,"jet",1,null],"saab_a32a":[14.65,13.0,"jet",1,null],"saab_a32a_red_adam":[14.65,13.0,"jet",1,null],"saab_aj37":[15.34,10.4,"jet",1,null,"PS-37"],"saab_ajs37":[15.34,10.4,"jet",1,null,"PS-37"],"saab_ajs37_early":[15.34,10.4,"jet",1,null,"PS-37"],"saab_b17a":[9.8,13.7,"prop",1,null],"saab_b17b":[9.8,13.7,"prop",1,null],"saab_b17bs":[10.0,13.7,"prop",1,null],"saab_b18a":[13.23,17.04,"prop",2,null],"saab_b18b":[13.23,17.04,"prop",2,null],"saab_b3c":[17.86,22.58,"prop",2,null],"saab_f35_wdns":[15.34,9.42,"jet",1,null],"saab_j29b":[10.227,11.0,"jet",1,null],"saab_j29d":[10.227,11.0,"jet",1,null],"saab_j29f":[10.227,11.0,"jet",1,null],"saab_j32b":[14.5,13.0,"jet",1,null,"PS-42 TA"],"saab_j35a":[15.34,9.42,"jet",1,null,"PS-03"],"saab_j35d":[15.34,9.42,"jet",1,null,"PS-03"],"saab_j35j":[15.34,9.42,"jet",1,null,"PS-011A 71H IR"],"saab_j35xs":[15.34,9.42,"jet",1,null,"PS-011A 71H IR"],"saab_ja37":[15.34,10.4,"jet",1,null,"PS-37"],"saab_ja37d":[15.34,10.4,"jet",1,null,"PS-37"],"saab_ja37di":[15.34,10.4,"jet",1,null,"PS-37"],"saab_ja37di_f21":[15.34,10.4,"jet",1,null,"PS-37"],"saab_jas39_pre_serie":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39a":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39c":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39c_hungary":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39c_south_africa":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39c_thailand":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39d":[14.1,8.4,"jet",1,null,"PS-05"],"saab_jas39e":[14.1,8.4,"jet",1,null,"ES-05"],"saab_sk60b":[10.8,9.5,"jet",2,null],"saab_t18b_1":[13.23,17.04,"prop",2,null],"saab_t18b_2":[13.23,17.04,"prop",2,null],"sb2c_1c":[11.1732,15.1591,"prop",1,null],"sb2c_4":[11.1732,15.1591,"prop",1,null],"sb2c_5":[11.1732,15.1591,"prop",1,null],"sb2c_5_france":[11.1732,15.1591,"prop",1,null],"sb2c_5_greece":[11.1732,15.1591,"prop",1,null],"sb2c_5_thailand":[11.1732,15.1591,"prop",1,null],"sb2u-2":[10.0,12.77,"prop",1,null],"sb2u-3":[10.0,12.77,"prop",1,null],"sb_25j_netherlands":[16.307,20.604,"prop",2,null],"sb_2m_100":[12.27,20.33,"prop",2,null],"sb_2m_100a":[12.27,20.33,"prop",2,null],"sb_2m_100a_spain":[12.27,20.33,"prop",2,null],"sb_2m_103_mv3":[12.27,20.33,"prop",2,null],"sb_2m_103c":[12.27,20.33,"prop",2,null],"sb_2m_103u":[12.27,20.33,"prop",2,null],"sb_2m_103u_china":[12.27,20.33,"prop",2,null],"sb_2m_103u_mv3":[12.27,20.33,"prop",2,null],"sb_2m_105":[12.27,20.33,"prop",2,null],"sbd-3":[9.96,12.66,"prop",1,null],"sc_1":[10.9728,12.4968,"prop",1,null],"scimitar_f1":[16.8463,11.3284,"jet",2,null],"scout_ah_mk1":[9.85,4.0,"heli",1,null],"se_203":[10.0,12.0,"jet",1,null,"AN/APQ-65"],"sea_fury_fb11":[10.55,11.71,"prop",1,null],"sea_fury_fb51":[10.55,11.71,"prop",1,null],"sea_harrier_fa2":[14.3,7.7,"jet",1,null,"Ferranti Blue Vixen"],"sea_hawk_fga50_netherlands":[11.58,11.2,"jet",1,null],"sea_hawk_fga6":[11.58,11.2,"jet",1,null],"sea_hawk_mk100":[11.58,11.2,"jet",1,null],"sea_venom_faw20":[10.0,12.0,"jet",1,null,"Mk.X"],"seafire_fr47":[9.96,11.3,"prop",1,null],"seafire_mk17":[9.12,11.25,"prop",1,null],"seafire_mk3":[9.12,11.23,"prop",1,null],"shackleton_mr_mk_2":[26.62,36.58,"prop",4,null],"sm_79_1936":[15.6,21.2,"prop",3,null],"sm_79_1936_italy":[15.6,21.2,"prop",3,null],"sm_79_1937":[15.6,21.2,"prop",3,null],"sm_79_1937_italy":[15.6,21.2,"prop",3,null],"sm_79_1939":[15.6,21.2,"prop",3,null],"sm_79_1939_italy":[15.6,21.2,"prop",3,null],"sm_79_1941":[15.6,21.2,"prop",3,null],"sm_79_1941_italy":[15.6,21.2,"prop",3,null],"sm_79_1942":[15.6,21.2,"prop",3,null],"sm_79_1942_italy":[15.6,21.2,"prop",3,null],"sm_79_1943":[15.6,21.2,"prop",3,null],"sm_79_1943_italy":[15.6,21.2,"prop",3,null],"sm_79_iar":[16.2,21.2,"prop",2,null],"sm_79_iar_italy":[16.2,21.2,"prop",2,null],"sm_91":[13.25,19.7,"prop",2,null],"sm_92":[13.69,18.54,"prop",2,null],"so_4050_vautour_2a":[17.65,15.1,"jet",2,null],"so_4050_vautour_2a_iaf":[17.65,15.1,"jet",2,null],"so_4050_vautour_2a_israel_iaf":[17.65,15.1,"jet",2,null],"so_4050_vautour_2b":[17.65,15.1,"jet",2,null],"so_4050_vautour_2n":[17.65,15.1,"jet",2,null,"DRAC-25A"],"so_4050_vautour_2n_iaf":[17.65,15.1,"jet",2,null,"DRAC-25A"],"so_8000_narval":[9.96,11.77,"prop",1,null],"soc_1":[8.179,10.82,"prop",1,null],"spitfire_f22":[9.96,11.3,"prop",1,null],"spitfire_f22_test":[9.96,11.3,"prop",1,null],"spitfire_f24":[9.96,11.3,"prop",1,null],"spitfire_fr_mk14e":[9.12,9.9,"prop",1,null],"spitfire_fr_mk14e_belgium":[9.12,9.9,"prop",1,null],"spitfire_ix":[9.12,11.25,"prop",1,null],"spitfire_ix_early":[9.12,11.25,"prop",1,null],"spitfire_ix_plagis":[9.12,11.25,"prop",1,null],"spitfire_ix_tutorial":[9.12,11.25,"prop",1,null],"spitfire_ix_usa":[9.12,11.25,"prop",1,null],"spitfire_ix_ussr":[9.12,11.25,"prop",1,null],"spitfire_lf_mk9c_cw_greece":[9.12,9.9,"prop",1,null],"spitfire_lf_mk9e_iaf":[9.12,9.9,"prop",1,null],"spitfire_lf_mk9e_weisman":[9.12,11.25,"prop",1,null],"spitfire_mk14c":[9.12,11.25,"prop",1,null],"spitfire_mk14e":[9.12,11.25,"prop",1,null],"spitfire_mk18e":[9.12,11.25,"prop",1,null],"spitfire_mk5b":[9.12,11.23,"prop",1,null],"spitfire_mk5b_italy":[9.12,11.23,"prop",1,null],"spitfire_mk5b_notrop":[9.12,11.23,"prop",1,null],"spitfire_mk5c":[9.12,11.23,"prop",1,null],"spitfire_mk5c_notrop":[9.12,11.23,"prop",1,null],"spitfire_mk9b":[9.12,11.25,"prop",1,null],"spitfire_mk9c":[9.12,11.25,"prop",1,null],"spitfire_mk9c_4cannons":[9.12,11.25,"prop",1,null],"spitfire_mk9c_iaf":[9.12,11.25,"prop",1,null],"spitfire_xvi":[9.2,9.9,"prop",1,null],"stirling_mk1":[26.6,30.2,"prop",4,null],"stirling_mk3":[26.6,30.2,"prop",4,null],"strikemaster_mk88":[10.274,11.23,"jet",1,null],"su-11":[10.55,11.8,"jet",2,null],"su-2_m82":[10.46,14.3,"prop",1,null],"su-2_mv5":[10.25,14.3,"prop",1,null],"su-2_tss1":[10.25,14.3,"prop",1,null],"su-6_am42":[9.24,13.58,"prop",1,null],"su-6_m71":[9.24,13.58,"prop",1,null],"su-7b":[16.607,9.309,"jet",1,null],"su-7bkl":[16.607,9.309,"jet",1,null],"su-7bkl_china_killstreak":[16.607,9.309,"jet",1,null],"su-7bkl_killstreak":[16.607,9.309,"jet",1,null],"su-7bmk":[16.607,9.309,"jet",1,null],"su-8":[13.53,20.5,"prop",2,null],"su-9":[10.55,11.2,"jet",2,null],"su_15tm":[21.5,9.35,"jet",2,null,"RP-26M"],"su_17m2":[18.868,13.7,"jet",1,10.04],"su_17m4":[18.868,13.7,"jet",1,10.04],"su_17m4_china_killstreak":[18.868,13.7,"jet",1,10.04],"su_17m4_killstreak":[18.868,13.7,"jet",1,10.04],"su_22m3":[18.86,13.7,"jet",1,10.04],"su_22m3_hungary":[18.86,13.7,"jet",1,10.04],"su_22m4":[18.868,13.7,"jet",1,10.04],"su_22m4_de_wtd61":[18.868,13.7,"jet",1,10.04],"su_22m4_iriaf":[18.868,13.7,"jet",1,10.04],"su_22um3k":[18.86,13.7,"jet",1,10.04],"su_24m":[22.67,17.64,"jet",2,10.4],"su_24m_china_killstreak":[22.67,17.64,"jet",2,10.4],"su_24m_killstreak":[22.67,17.64,"jet",2,10.4],"su_25":[14.16,14.36,"jet",2,null],"su_25_558arz":[14.16,14.36,"jet",2,null],"su_25k":[14.16,14.36,"jet",2,null],"su_25sm3":[14.16,14.36,"jet",2,null],"su_25t":[14.16,14.36,"jet",2,null],"su_25tm":[14.16,14.36,"jet",2,null],"su_27":[21.93,14.7,"jet",2,null,"N001"],"su_27sm":[21.93,14.7,"jet",2,null,"N001"],"su_30mk2v_venezuela":[21.93,14.7,"jet",2,null,"N001"],"su_30mkk":[21.93,14.7,"jet",2,null,"N001"],"su_30mkm":[21.93,14.7,"jet",2,null,"N011M"],"su_30sm":[21.93,14.7,"jet",2,null,"N011R"],"su_30sm2":[21.93,14.7,"jet",2,null,"N035"],"su_33":[21.93,14.7,"jet",2,null,"N001"],"su_34":[23.4,14.7,"jet",2,null,"V004"],"su_35s":[21.93,14.7,"jet",2,null,"N035"],"su_6_single":[9.24,13.58,"prop",1,null],"sunderland_mk3a":[28.69,34.38,"prop",4,null],"sunderland_mk5":[28.69,34.38,"prop",4,null],"super_etendard_97":[14.35,9.6,"jet",1,null],"super_hind_mk3":[17.51,6.4,"heli",2,null],"swift_f1":[12.64,9.86,"jet",1,null],"swordfish_mk1":[11.0716,19.615,"prop",1,null],"swordfish_mk2":[11.0716,19.615,"prop",1,null],"t2":[16.55,7.88,"jet",2,null,"AN/APG-59"],"t2_early":[16.55,7.88,"jet",2,null,"AN/APG-59"],"t_129_atak":[16.0,3.4,"heli",2,null],"tandem_mai":[7.0,9.8,"prop",1,null],"tb_3_m17_32":[24.4,39.5,"prop",4,null],"tbd-1_1937":[12.833,15.2,"prop",1,null],"tbd-1_1938":[12.833,15.2,"prop",1,null],"tbf-1c":[12.23,16.505,"prop",1,null],"tempest_mk2":[10.49,12.49,"prop",1,null],"tempest_mkv":[10.26,12.49,"prop",1,null],"thunderbolt_mk1":[10.99,12.444,"prop",1,null],"tiger_hac_france":[16.0,4.5,"heli",2,null],"tiger_had_block2_france":[16.0,4.5,"heli",2,null],"tiger_had_france":[16.0,4.5,"heli",2,null],"tiger_had_spain":[16.0,4.5,"heli",2,null],"tiger_hap_france":[16.0,4.5,"heli",2,null],"tiger_uht":[16.0,4.5,"heli",2,null],"tis_ma":[11.7,15.5,"prop",2,null],"tornado_gr1":[16.7,13.91,"jet",2,8.56],"tornado_gr4":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1_britain_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1_france_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1_italy_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta1_sweden_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_assta3_sle":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_mfg":[16.7,13.91,"jet",2,8.56],"tornado_ids_de_wtd61":[16.7,13.91,"jet",2,8.56],"tornado_ids_it":[16.7,13.91,"jet",2,8.56],"tornado_ids_it_mod95":[16.7,13.91,"jet",2,8.56],"tornado_ids_it_mod95_killstreak":[16.7,13.91,"jet",2,8.56],"tornado_ids_it_ret8":[16.7,13.91,"jet",2,8.56],"tu-1":[13.6,18.86,"prop",2,null],"tu-2":[13.8,18.86,"prop",2,null],"tu-2_early":[13.8,18.86,"prop",2,null],"tu-2_postwar":[13.8,18.86,"prop",2,null],"tu-2_postwar_china":[13.8,18.86,"prop",2,null],"tu-2_postwar_late":[13.8,18.86,"prop",2,null],"tu-2_postwar_late_hungary":[13.8,18.86,"prop",2,null],"tu_14t":[22.0,21.7,"jet",6,null],"tu_4":[30.175,43.047,"prop",4,null],"tu_4_china":[30.175,43.047,"prop",4,null],"tu_4_china_killstreak":[30.175,43.047,"prop",4,null],"tu_4_killstreak":[30.175,43.047,"prop",4,null],"tu_95m":[46.17,50.04,"prop",4,null],"typhoon_mk1a":[9.7,12.675,"prop",1,null],"typhoon_mk1b":[9.7,12.675,"prop",1,null],"typhoon_mk1b_late":[9.7,12.675,"prop",1,null],"ucav_mq_1_predator":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_france_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_germany_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_iaf_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_italy_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_japan_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_sweden_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_uk_killstreak":[8.23,14.4,"prop",1,null],"ucav_mq_1_predator_usa_killstreak":[8.23,14.4,"prop",1,null],"ucav_orion":[8.23,14.4,"prop",1,null],"ucav_orion_killstreak":[8.23,14.4,"prop",1,null],"ucav_wing_loong_i":[8.23,14.4,"prop",1,null],"ucav_wing_loong_i_killstreak":[8.23,14.4,"prop",1,null],"uh_1b":[12.98,3.2,"heli",1,null],"uh_1b_japan":[12.98,3.2,"heli",1,null],"uh_1c":[12.98,3.2,"heli",1,null],"uh_1c_xm_30":[12.98,3.2,"heli",1,null],"uh_1d":[12.98,3.2,"heli",1,null],"v_11g":[11.42,15.24,"prop",1,null],"v_12d":[11.42,15.24,"prop",1,null],"v_156_b1":[10.0,12.77,"prop",1,null],"v_156_f":[10.0,12.77,"prop",1,null],"vampire_fb5":[10.1,12.58,"jet",1,null],"vampire_fb52_finland":[10.1,12.58,"jet",1,null],"vampire_fb52a_italy":[10.1,12.58,"jet",1,null],"vampire_fb5_j28b":[10.1,12.58,"jet",1,null],"venom_fb4":[10.0,12.0,"jet",1,null],"vl_myrsky_2_late":[8.33,11.0,"prop",1,null],"walrus_mk1":[11.455,13.97,"prop",1,null],"washington_b1":[30.175,43.047,"prop",4,null],"wasp_has_mk1":[9.85,4.0,"heli",1,null],"wellington_mk10":[18.59,26.26,"prop",2,null],"wellington_mk1c":[18.67,26.26,"prop",2,null],"wellington_mk1c_late":[18.67,26.26,"prop",2,null],"wellington_mk1c_luftwaffe":[18.67,26.26,"prop",2,null],"wellington_mk3":[18.59,26.26,"prop",2,null],"wessex_mk5":[17.51,3.2,"heli",2,null],"whirlwind_mk1":[9.83,13.72,"prop",2,null],"wirraway":[8.487,13.1064,"prop",1,null],"wm_21":[9.64,12.9,"prop",1,null],"wyvern_s4":[12.8,13.4,"prop",1,null],"xa_38":[15.8,20.45,"prop",2,null],"xf5u_1":[11.56,7.2,"prop",2,null],"yah_64":[16.0,4.9,"heli",2,null],"yak-1_early":[8.5,9.74,"prop",1,null],"yak-1b":[8.5,9.74,"prop",1,null],"yak-28b":[20.02,11.78,"jet",2,null],"yak-38":[15.98,7.02,"jet",3,null],"yak-38m":[15.98,7.02,"jet",3,null],"yak-4":[10.08,14.0,"prop",2,null],"yak-7b":[8.5,9.74,"prop",1,null],"yak-9b":[8.5,9.74,"prop",1,null],"yak_130_early":[11.5,9.8,"jet",2,null],"yak_141":[15.98,10.2,"jet",3,null,"N010"],"yak_1_litvyak":[8.5,9.74,"prop",1,null],"yak_2_kabb":[9.8,14.0,"prop",2,null],"z_10":[14.15,5.5,"heli",2,null],"z_1007_bis_serie3":[18.47,24.8,"prop",3,null],"z_1007_bis_serie5":[18.47,24.8,"prop",3,null],"z_10a":[14.15,5.5,"heli",2,null],"z_10me":[14.15,5.5,"heli",2,null,"Z-10 FCR"],"z_11wa":[16.0,3.8,"heli",1,null],"z_19":[16.0,3.8,"heli",2,null,"RN-01-II"],"z_19e":[16.0,3.8,"heli",2,null],"z_9w":[16.0,3.8,"heli",2,null],"z_9wa":[16.0,3.8,"heli",2,null],"zeppelin":[200.0,100.0,"prop",6,null],"a6m2_zero_usa":[9.05,11.8,"prop",1,null],"a7he1":[9.3,9.1,"prop",1,null],"ah-64d":[16.0,4.9,"prop",2,null],"ariete":[9.6,7.5,"jet",2,null],"b_239_finland":[7.938,10.668,"prop",1,null],"beaufighter_mk1_40mm":[12.7,17.63,"prop",2,null],"bf-109a_1":[8.738,9.867,"prop",1,null],"bf-109b_2":[8.738,9.867,"prop",1,null],"bf-109c_1":[8.738,9.867,"prop",1,null],"bf-109c_1_promo":[8.738,9.867,"prop",1,null],"bf-109e-3_japan":[8.738,9.867,"prop",1,null],"bf-109f-4_usa":[9.16,9.86,"prop",1,null],"bf-110c-6":[12.65,16.276,"prop",2,null],"bi":[6.4,6.48,"prop",1,null],"boomerang_mki":[8.17483,10.9728,"prop",1,null],"bv-155b-1":[12.1,20.33,"prop",1,null],"c-47":[19.647,28.813,"prop",2,null],"caudron_cr714":[8.632,8.97,"prop",1,null],"cr_32":[7.453,10.8,"prop",1,null],"cr_32_bis":[7.453,10.8,"prop",1,null],"cr_32_quater":[7.453,10.8,"prop",1,null],"cw_21":[8.077,10.67,"prop",1,null],"d_371":[7.44,11.8,"prop",1,null],"d_371_hs9":[7.44,11.8,"prop",1,null],"d_373":[7.44,11.22,"prop",1,null],"d_500":[7.718,12.092,"prop",1,null],"d_501":[7.718,12.092,"prop",1,null],"d_510":[7.718,12.092,"prop",1,null],"d_510c":[7.718,12.092,"prop",1,null],"d_520":[8.6,10.2,"prop",1,null],"d_520_france":[8.6,10.2,"prop",1,null],"d_521":[8.6,10.2,"prop",1,null],"do_217j_2":[18.2,19.0,"prop",2,null],"do_217n_2":[18.2,19.0,"prop",2,null],"do_335a_0":[13.85,13.8,"prop",2,null],"dummy_plane":[8.5,9.74,"prop",1,null],"f-104a":[16.7,6.69,"jet",1,null,"AN/ASG-14"],"f-104a_china":[16.7,6.69,"jet",1,null,"AN/ASG-14"],"f-86k_late":[12.49,11.917,"jet",1,null,"AN/APS-21"],"f-86k_late_german":[12.49,11.917,"jet",1,null,"AN/APS-21"],"f-86k_late_italy":[12.49,11.917,"jet",1,null,"AN/APS-21"],"f-89b":[16.3068,17.05,"jet",2,null],"f-89c_30mm":[16.3068,17.05,"jet",2,null],"f-89c_rocket":[16.3068,17.05,"jet",2,null],"f-8e_fn":[16.52,10.8204,"jet",1,null,"AN/APQ-104"],"f2a-1":[7.833,10.67,"prop",1,null],"f2a-1_nvidia":[7.833,10.67,"prop",1,null],"f2a-1_thach":[7.833,10.67,"prop",1,null],"f4f-4_martlet_mk4":[8.712,11.582,"prop",1,null],"f4u-1a_japan":[10.26,12.49,"prop",1,null],"f4u-1a_usmc":[10.26,12.49,"prop",1,null],"f_101c":[20.54,12.1,"jet",2,null],"f_106a_1972":[14.77,11.67,"jet",1,null],"f_16a_block_15_adf":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16a_block_15_adf_italy":[15.1,9.44,"jet",1,null,"AN/APG-66"],"f_16d_block_40_barak_2_missile_test":[15.1,9.44,"jet",1,null,"AN/APG-68"],"fa_18c_finland":[17.1,11.5,"jet",2,null,"AN/APG-65"],"fau-1":[7.75,5.7,"prop",1,null],"ffvs_j22_a":[7.8,10.0,"prop",1,null],"ffvs_j22_b":[7.8,10.0,"prop",1,null],"fiat_cr42":[8.257,11.22,"prop",1,null],"fiat_cr42_italy":[8.257,11.22,"prop",1,null],"fiat_cr42_j11":[8.257,11.22,"prop",1,null],"fiat_cr42_marcolin":[8.257,11.22,"prop",1,null],"fiat_cr42_marcolin_italy":[8.257,11.22,"prop",1,null],"fiat_g50_seria2":[8.03,10.99,"prop",1,null],"fiat_g50_seria2_italy":[8.03,10.99,"prop",1,null],"fokker_d21_mod20":[8.11,11.0,"prop",1,null],"fokker_d21_netherlands":[8.11,11.0,"prop",1,null],"fokker_d21_serie3_finland":[8.11,11.0,"prop",1,null],"fokker_d23":[10.0,11.5,"prop",2,null],"fokker_d7":[6.95,8.9,"prop",1,null],"fury_mk1":[8.24,11.79,"prop",1,null],"fury_mk2":[8.24,11.79,"prop",1,null],"fw-190a-1":[8.85,10.38,"prop",1,null],"fw-190a-4":[8.85,10.506,"prop",1,null],"fw-190a-5":[8.95,10.506,"prop",1,null],"fw-190a-5_japan":[8.95,10.506,"prop",1,null],"fw-190a-8_france":[8.95,10.506,"prop",1,null],"fw-190a-8_usa":[8.95,10.506,"prop",1,null],"fw-190c":[9.5,12.3,"prop",1,null],"fw-190d-9_ussr":[10.2,10.506,"prop",1,null],"fw_190a_5_u14":[8.95,10.506,"prop",1,null],"g8n2":[22.935,32.54,"prop",4,null],"gl_832":[8.74,14.5,"prop",1,null],"gladiator_j8a":[8.36,12.541,"prop",1,null],"gladiator_j8a_iacobi":[8.36,12.541,"prop",1,null],"gladiator_mk1_belgium":[8.36,12.541,"prop",1,null],"gladiator_mk1_china":[8.36,12.541,"prop",1,null],"gladiator_mk2":[8.36,12.541,"prop",1,null],"gladiator_mk2_france":[8.36,12.541,"prop",1,null],"gladiator_mk2_navy":[8.36,12.541,"prop",1,null],"gladiator_mk2_silver":[8.36,12.541,"prop",1,null],"gladiator_mk2_tuck":[8.36,12.541,"prop",1,null],"go229_v3":[7.47,16.8,"jet",2,null],"h-75a-1_finland":[8.69,11.37,"prop",1,null],"h-75a-1_france":[8.69,11.37,"prop",1,null],"h-75a-1_france39":[8.69,11.37,"prop",1,null],"h-75a-2_finland":[8.69,11.37,"prop",1,null],"h-75a-2_france":[8.69,11.37,"prop",1,null],"h-75a-2_luftwaffe":[8.69,11.37,"prop",1,null],"h-75a-3_finland":[8.69,11.37,"prop",1,null],"h-75a-3_france":[8.69,11.37,"prop",1,null],"h-75a-3_france_vishy":[8.69,11.37,"prop",1,null],"h-75a-4_finland":[8.69,11.37,"prop",1,null],"h-75a-4_france":[8.69,11.37,"prop",1,null],"h-75a-4_luftwaffe":[8.69,11.37,"prop",1,null],"h-75a-4_raf":[8.69,11.37,"prop",1,null],"h-75a-5":[8.69,11.37,"prop",1,null],"h-75a-6":[8.69,11.37,"prop",1,null],"h-75a-7":[8.69,11.37,"prop",1,null],"h-75m":[8.69,11.37,"prop",1,null],"h-75m_china":[8.69,11.37,"prop",1,null],"h-75n":[8.69,11.37,"prop",1,null],"he-162a-1":[9.05,7.2,"jet",1,null],"he-162a-2":[9.05,7.2,"jet",1,null],"he51a1":[8.438,13.75,"prop",1,null],"he51b1":[8.438,13.75,"prop",1,null],"he_100d_1":[8.2,9.4,"prop",1,null],"he_112a_0":[8.9,11.5,"prop",1,null],"he_112b_0":[9.3,9.1,"prop",1,null],"he_112b_1":[9.3,9.1,"prop",1,null],"he_112b_1_italy":[9.3,9.1,"prop",1,null],"he_112b_2":[9.3,9.1,"prop",1,null],"he_112v_5":[8.9,11.5,"prop",1,null],"he_219a_7":[15.54,18.5,"prop",2,null],"hs-129b-3":[9.84,14.2,"prop",2,null],"hunter_f1":[12.8,10.26,"jet",1,null],"hunter_f50_sweden":[12.8,10.26,"jet",1,null],"hunter_f6_holland":[12.8,10.26,"jet",1,null],"hurricane_mk1":[9.58,12.192,"prop",1,null],"hurricane_mk1_late":[9.58,12.192,"prop",1,null],"hurricane_mk1_late_ep":[9.58,12.192,"prop",1,null],"hurricane_mk1_late_finland":[9.58,12.192,"prop",1,null],"hurricane_mk1b":[9.58,12.192,"prop",1,null],"hurricane_mk1c":[9.58,12.192,"prop",1,null],"i-16_chung_28":[5.985,9.0,"prop",1,null],"i-16_type5":[5.985,9.0,"prop",1,null],"i-16_type5_1935_china":[5.985,9.0,"prop",1,null],"i_225":[9.5,11.0,"prop",1,null],"i_29":[9.8,14.0,"prop",2,null],"j5n1":[11.5,14.0,"prop",2,null],"j6b":[7.28,11.99,"prop",1,null],"j8m1":[5.92,9.3,"prop",1,null],"j9_early":[8.18,10.97,"prop",1,null],"j_8f_missile_test":[14.1,9.3,"jet",2,null,"Type 1492"],"javelin_fmk9":[17.15,15.85,"jet",2,null,"AN/APS-21"],"ju-388j":[16.14,22.08,"prop",2,null],"ju-52":[17.875,29.0,"prop",3,null],"ju-87g_1":[10.83,13.8,"prop",1,null],"ju-87g_2":[10.83,14.98,"prop",1,null],"ju_88g_1_mistel":[14.359,18.25,"prop",2,null],"ki-27_otsu":[7.529,11.31,"prop",1,null],"ki-27_otsu_china":[7.529,11.31,"prop",1,null],"ki-27_otsu_ep":[7.529,11.31,"prop",1,null],"ki-45_ko":[10.6,15.07,"prop",2,null],"ki-45_ko_tei":[10.6,15.07,"prop",2,null],"ki-96":[11.45,15.7,"prop",2,null],"ki_102_otsu":[11.45,15.7,"prop",2,null],"ki_108":[13.05,17.3,"prop",2,null],"ki_109":[18.7,22.5,"prop",2,null],"ki_10_1":[7.2,12.48,"prop",1,null],"ki_10_1_commander":[7.2,12.48,"prop",1,null],"ki_10_2":[7.72,12.82,"prop",1,null],"ki_10_2_commander":[7.72,12.82,"prop",1,null],"ki_43_1":[8.92,11.43,"prop",1,null],"ki_43_2_late":[8.92,10.84,"prop",1,null],"ki_43_3_ko":[8.92,10.84,"prop",1,null],"ki_44_1":[8.85,9.45,"prop",1,null],"ki_44_1_ep":[8.85,9.45,"prop",1,null],"ki_61_1a_ko":[8.74,12.0,"prop",1,null],"ki_61_1a_otsu_usa":[8.74,12.0,"prop",1,null],"la-11":[8.46,9.8,"prop",1,null],"la-11_china":[8.46,9.8,"prop",1,null],"la-15":[9.563,8.83,"jet",1,null],"la-5fn_luftwaffe":[8.81,9.8,"prop",1,null],"la-9":[8.46,9.8,"prop",1,null],"la-9_china":[8.46,9.8,"prop",1,null],"la_174":[9.563,8.83,"jet",1,null],"la_200_toriy":[16.35,12.96,"jet",2,null],"lagg-3-1":[8.81,9.8,"prop",1,null],"lagg-3-34":[8.844,9.8,"prop",1,null],"lagg-3-4":[8.844,9.8,"prop",1,null],"lagg-3-8":[8.844,9.8,"prop",1,null],"li-2":[19.647,28.813,"prop",2,null],"li_2_1938":[19.647,28.813,"prop",2,null],"lightning_f6":[16.84,10.62,"jet",2,null,"AI Mk.23"],"mb_151c1":[9.104,10.68,"prop",1,null],"mb_152c1":[9.104,10.68,"prop",1,null],"mb_157":[9.7,10.68,"prop",1,null],"mb_5":[11.5,10.66,"prop",1,null],"mc-202":[8.85,10.58,"prop",1,null],"mc-202_d":[8.85,10.58,"prop",1,null],"mc-202_ec":[8.85,10.58,"prop",1,null],"mc-202_italy":[8.85,10.58,"prop",1,null],"mc-205_n2":[9.549,11.25,"prop",1,null],"mc-205_serie1":[8.85,10.58,"prop",1,null],"mc-205_serie3":[8.85,10.58,"prop",1,null],"mc200_serie3":[8.196,10.58,"prop",1,null],"mc200_serie3_italy":[8.196,10.58,"prop",1,null],"mc200_serie7":[8.196,10.58,"prop",1,null],"mc200_serie7_italy":[8.196,10.58,"prop",1,null],"md_452_mystere_2a":[12.243,11.33,"jet",1,null],"me-163b-0":[5.92,9.3,"prop",1,null],"me-163b":[5.92,9.3,"prop",1,null],"me-262a-1a_u4":[10.58,12.5,"jet",2,null],"me-262a-1b":[10.58,12.5,"jet",2,null],"me-262a1_u1":[10.58,12.5,"jet",2,null],"me-262c-1a":[10.58,12.5,"jet",3,null],"me-262c-2b":[10.58,12.5,"jet",4,null],"me-410a-1_u4":[12.15,16.4,"prop",2,null],"me-410b-2_u4":[12.15,16.4,"prop",2,null],"me-410b-6_r3":[12.15,16.4,"prop",2,null],"meteor_nfmk13":[14.8,13.1,"jet",2,null],"mi-35":[17.51,6.4,"prop",2,null],"mig-17p_lim_5p":[11.264,9.6,"jet",1,null],"mig-21_bis_event":[14.1,7.15,"jet",1,null,"Sapphire-21"],"mig-9":[9.75,10.0,"jet",2,null],"mig-9_china":[9.75,10.0,"jet",2,null],"mig-9_late_china":[9.75,10.0,"jet",2,null],"mig-9_ussr":[9.75,10.0,"jet",2,null],"mig_25pd":[23.4,14.0,"jet",2,null,"Sapphire-25"],"mig_29smt_9_19_missile_test":[15.1,11.36,"jet",2,null,"N010"],"mig_3_series_1_15":[8.255,10.2,"prop",1,null],"mig_3_series_1_15_bk_pod":[8.255,10.2,"prop",1,null],"mig_3_series_1_15_no_radio":[8.255,10.2,"prop",1,null],"mig_3_series_1_15_romania":[8.255,10.2,"prop",1,null],"mig_3_series_34":[8.255,10.2,"prop",1,null],"mig_3u":[8.255,10.2,"prop",1,null],"mirage_2000_5ei":[15.3,9.0,"jet",1,null,"Thales RDY"],"mirage_2000_5f_missile_test":[15.3,9.0,"jet",1,null,"Thales RDY"],"morko_morane":[8.17,10.62,"prop",1,null],"mosquito_f_mk2_norway":[12.44,16.51,"prop",2,null],"mosquito_fb_mk18":[12.44,16.51,"prop",2,null],"mosquito_j30_sweden":[12.44,16.51,"prop",2,null],"mosquito_nf_mk2":[12.44,16.51,"prop",2,null],"ms_405c1":[8.17,10.62,"prop",1,null],"ms_406c1":[8.17,10.62,"prop",1,null],"ms_410c1":[8.17,10.62,"prop",1,null],"night_fighter_mk_2":[14.32,18.694,"prop",2,null],"nimrod_mk1":[8.24,13.75,"prop",1,null],"nimrod_mk2":[8.24,13.75,"prop",1,null],"osprey_mk4":[8.94,11.28,"prop",1,null],"p-36a":[8.69,11.37,"prop",1,null],"p-36a_brown":[8.69,11.37,"prop",1,null],"p-36a_rasmussen":[8.69,11.37,"prop",1,null],"p-36c":[8.69,11.37,"prop",1,null],"p-36c_rb":[8.69,11.37,"prop",1,null],"p-36g":[8.69,11.37,"prop",1,null],"p-38e":[11.56,15.8496,"prop",2,null],"p-38k":[11.56,15.8496,"prop",2,null],"p-39n_su":[9.194,10.36,"prop",1,null],"p-39q_25":[9.194,10.36,"prop",1,null],"p-43a-1":[8.6805,10.97,"prop",1,null],"p-43a-1_china":[8.6805,10.97,"prop",1,null],"p-47d_16_re_germany":[10.99,12.444,"prop",1,null],"p-47d_luftwaffe":[10.617,12.444,"prop",1,null],"p-51_mk1":[9.82067,11.285,"prop",1,null],"p-51_mk1a_usaaf":[9.82067,11.285,"prop",1,null],"p-51b":[9.82067,11.285,"prop",1,null],"p-51c-10_france":[9.838,11.286,"prop",1,null],"p-51c-11-nt_japan":[9.838,11.286,"prop",1,null],"p-59a":[12.62,13.86,"jet",2,null],"p-66":[8.661,10.92,"prop",1,null],"p_108a_serie2":[22.1,32.0,"prop",4,null],"p_35a":[8.18,10.97,"prop",1,null],"pandora_mk_1":[14.32,18.694,"prop",2,null],"po-2_nw":[8.92,10.84,"prop",1,null],"potez_630":[11.07,16.0,"prop",2,null],"r_38_belgium":[8.8,11.64,"prop",1,null],"re_2000_heja_1":[7.99,11.0,"prop",1,null],"re_2000_heja_2":[8.39,11.0,"prop",1,null],"re_2000_int":[7.99,11.0,"prop",1,null],"re_2000_j20":[7.99,11.0,"prop",1,null],"re_2001_serie1":[7.99,11.0,"prop",1,null],"re_2001_serie1_ep":[7.99,11.0,"prop",1,null],"ro_43":[9.715,11.574,"prop",1,null],"ro_44":[9.715,11.574,"prop",1,null],"saab_j21a_1":[10.45,11.6,"prop",1,null],"saab_j21a_2":[10.45,11.6,"prop",1,null],"saab_j21ra":[10.45,11.6,"jet",1,null],"saab_j29a":[10.227,11.0,"jet",1,null],"saab_jas39c_south_africa_missile_test":[14.1,8.4,"jet",1,null,"PS-05"],"sagittario_2":[9.563,7.5,"jet",1,null],"seafire_mk3_france":[9.12,11.23,"prop",1,null],"so_4050_vautour_2n_late":[17.65,15.1,"jet",2,null,"DRAC-32A"],"spad_13":[6.25,12.25,"prop",1,null],"spad_13_event":[6.25,12.25,"prop",1,null],"spitfire_mk1":[9.12,11.25,"prop",1,null],"spitfire_mk5b_float":[9.12,11.23,"prop",1,null],"spitfiremkii":[9.12,11.23,"prop",1,null],"spitfiremkiia":[9.12,11.23,"prop",1,null],"spitfiremkiia_ep":[9.12,11.23,"prop",1,null],"su-6_am42_23":[9.24,13.58,"prop",1,null],"swift_f7":[12.64,9.86,"jet",1,null],"ta-152c":[10.82,11.0,"prop",1,null],"ta-152h-1":[10.82,14.44,"prop",1,null],"ta_154a_1":[12.6,16.3,"prop",2,null],"tempest_mkv_luftwaffe":[10.26,12.49,"prop",1,null],"tempest_mkv_vikkers":[10.26,12.49,"prop",1,null],"tornado_adv":[18.6,13.91,"jet",2,8.56,"AI.24 Foxhunter"],"tornado_f3":[18.6,13.91,"jet",2,8.56,"AI.24 Foxhunter"],"tornado_f3_late":[18.6,13.91,"jet",2,8.56,"AI.24 Foxhunter"],"ucav_recon_micro":[3.5,3.8,"prop",1,null],"ucav_recon_micro_360":[3.5,3.8,"prop",1,null],"ucav_recon_micro_flir":[3.5,3.8,"prop",1,null],"vb_10_02":[13.0,15.5,"prop",2,null],"vb_10c1":[13.0,15.5,"prop",2,null],"vg_33":[8.81,10.8,"prop",1,null],"welkin_fmk1":[12.65,21.34,"prop",2,null],"whirlwind_p9":[9.83,13.72,"prop",2,null],"wm_23":[9.1,9.6,"prop",1,null],"xf5f":[8.75,12.8016,"prop",2,null],"xp-50":[9.73,12.8016,"prop",2,null],"xp-55":[9.76,11.1,"prop",1,null],"yak-15":[8.5,9.2,"jet",1,null],"yak-15_early":[8.5,9.2,"jet",1,null],"yak-17":[8.5,9.2,"jet",1,null],"yak-1b_luftwaffe":[8.5,9.74,"prop",1,null],"yak-23":[8.1,8.7,"jet",1,null],"yak-3":[8.5,9.2,"prop",1,null],"yak-30d":[8.58,8.5,"jet",1,null],"yak-3_eremin":[8.5,9.2,"prop",1,null],"yak-3_france":[8.5,9.2,"prop",1,null],"yak-3_test":[8.5,9.2,"prop",1,null],"yak-3_vk107":[8.5,9.2,"prop",1,null],"yak-3p":[8.5,9.2,"prop",1,null],"yak-3t":[8.5,9.2,"prop",1,null],"yak-3u":[8.5,9.4,"prop",1,null],"yak-9":[8.5,9.74,"prop",1,null],"yak-9k":[8.5,9.74,"prop",1,null],"yak-9m":[8.5,9.74,"prop",1,null],"yak-9p":[8.5,9.74,"prop",1,null],"yak-9p_hungary":[8.5,9.74,"prop",1,null],"yak-9t":[8.5,9.74,"prop",1,null],"yak-9t_france":[8.5,9.74,"prop",1,null],"yak-9u":[8.5,9.74,"prop",1,null],"yak-9ut":[8.5,9.74,"prop",1,null],"yp-38":[11.56,15.8496,"prop",2,null]};
const wingLimits = {"f_16a_block_10":[[1555.0,2.2]],"mirage_2000c_s5":[[1545.0,2.35]],"mig_29_9_12":[[1575.0,2.35]],"f_35a":[[1480.0,1.76]],"j_35":[[1470.0,1.9]],"rafale_c_f3":[[1458.0,2.0]],"ef_2000a_aesa":[[1607.0,2.46]],"su_35s":[[1540.0,2.37]],"f_15ex":[[1629.0,2.55]],"j_10c":[[1543.0,2.1]],"f_117":[[1021.0,0.96]],"av_8b_plus":[[1137.0,1.1]],"av_8b_plus_italy":[[1137.0,1.1]],"cf_188a_canada":[[1477.0,2.1]],"dh_110_sea_vixen":[[1185.0,1.1]],"ef_2000_aesa":[[1607.0,2.46]],"ef_2000_block_10":[[1607.0,2.46]],"ef_2000_fgr4":[[1607.0,2.46]],"ef_2000_typhoon_aesa":[[1607.0,2.46]],"ef_2000a":[[1607.0,2.46]],"etndard_4m":[[1263.0,1.35]],"f-104c":[[1555.0,2.3]],"f-104g":[[1555.0,2.3]],"f-104g_belgium":[[1555.0,2.3]],"f-104g_china":[[1555.0,2.3]],"f-104g_italy":[[1555.0,2.3]],"f-104j":[[1555.0,2.3]],"f-104s":[[1555.0,2.3]],"f-104s_asa":[[1555.0,2.3]],"f-104s_cb":[[1555.0,2.3]],"f-105d":[[1575.0,2.3]],"f-5e":[[1458.0,1.75]],"f-5e_aidc":[[1458.0,1.75]],"f-5e_fcu_thailand":[[1458.0,1.75]],"f-5e_switzerland":[[1458.0,1.75]],"f-5t_thailand":[[1458.0,1.75]],"f-5th_thailand":[[1458.0,1.75]],"f-8e":[[1555.0,2.1]],"f1":[[1365.0,1.85]],"f4d_1":[[1283.0,1.55]],"f8u-2":[[1555.0,2.1]],"f_102a_greece":[[1274.0,1.6]],"f_105d_japan_killstreak":[[1575.0,2.3]],"f_105d_killstreak":[[1575.0,2.3]],"f_15a":[[1629.0,2.4]],"f_15a_iaf":[[1629.0,2.4]],"f_15c_baz_msip":[[1629.0,2.4]],"f_15c_golden_eagle":[[1629.0,2.4]],"f_15c_msip2":[[1629.0,2.4]],"f_15e":[[1629.0,2.55]],"f_15i_raam":[[1629.0,2.55]],"f_15ia":[[1629.0,2.55]],"f_15j":[[1629.0,2.4]],"f_15j_kai":[[1629.0,2.4]],"f_16a_block_10_iaf":[[1555.0,2.2]],"f_16a_block_10_netz_mod":[[1555.0,2.2]],"f_16a_block_10_norway":[[1555.0,2.2]],"f_16a_block_15_adf_britain_killstreak":[[1555.0,2.2]],"f_16a_block_15_adf_france_killstreak":[[1555.0,2.2]],"f_16a_block_15_adf_germany_killstreak":[[1555.0,2.2]],"f_16a_block_15_adf_italy_killstreak":[[1555.0,2.2]],"f_16a_block_15_adf_killstreak":[[1555.0,2.2]],"f_16a_block_15_adf_sweden_killstreak":[[1555.0,2.2]],"f_16a_block_15_belgium":[[1555.0,2.2]],"f_16a_block_15_ocu_belgium":[[1555.0,2.2]],"f_16a_block_15_ocu_thailand":[[1555.0,2.2]],"f_16a_block_20_mlu":[[1555.0,2.2]],"f_16a_block_20_mlu_killstreak":[[1555.0,2.2]],"f_16a_block_5_netherlands":[[1555.0,2.2]],"f_16a_block_72v_china":[[1555.0,2.2]],"f_16aj":[[1555.0,2.2]],"f_16am_block_15_mlu_belgium":[[1555.0,2.2]],"f_16am_block_20_mlu_netherlands":[[1555.0,2.2]],"f_16am_block_20_mlu_norway":[[1555.0,2.2]],"f_16bm_indonesia":[[1555.0,2.2]],"f_16c_block_40_barak_2":[[1555.0,2.2]],"f_16c_block_50":[[1555.0,2.2]],"f_16c_block_50_missile_test":[[1555.0,2.2]],"f_16c_block_52_aesa":[[1555.0,2.2]],"f_16d_block_40_barak_2":[[1555.0,2.2]],"f_16d_block_40_barak_2_killstreak":[[1555.0,2.2]],"f_16i_sufa":[[1555.0,2.2]],"f_16xl":[[1555.0,2.2]],"f_20a":[[1527.0,2.0]],"f_2a":[[1555.0,2.1]],"f_2a_adtw":[[1555.0,2.1]],"f_2a_killstreak":[[1555.0,2.1]],"f_35a_finland":[[1480.0,1.76]],"f_35a_germany":[[1480.0,1.76]],"f_35a_italy":[[1480.0,1.76]],"f_35a_japan":[[1480.0,1.76]],"f_35a_netherlands":[[1480.0,1.76]],"f_35a_raaf":[[1480.0,1.76]],"f_35i_adir":[[1480.0,1.76]],"fa_18a":[[1477.0,2.1]],"fa_18a_hug_2_raaf":[[1477.0,2.1]],"fa_18a_raaf":[[1477.0,2.1]],"fa_18c_early":[[1477.0,2.1]],"fa_18c_late":[[1477.0,2.1]],"fa_18c_late_switzerland":[[1477.0,2.1]],"fa_18c_mlu_2_finland":[[1477.0,2.1]],"fa_18c_switzerland":[[1477.0,2.1]],"fa_18d_late":[[1477.0,2.1]],"fa_18d_late_malaysia":[[1477.0,2.1]],"fa_18e_block_2":[[1497.0,2.1]],"fa_18f_block_2_raaf":[[1497.0,2.1]],"harrier_frs1":[[1463.0,1.25]],"harrier_frs1_early":[[1463.0,1.25]],"hawk_200_rda":[[1115.0,1.26]],"hawk_209_indonesia":[[1115.0,1.26]],"j_10a":[[1543.0,2.1]],"j_10a_killstreak":[[1543.0,2.1]],"j_11":[[1540.0,2.35]],"j_11a":[[1540.0,2.35]],"j_11b":[[1540.0,2.35]],"j_15":[[1540.0,2.35]],"j_15t":[[1540.0,2.4]],"j_16":[[1540.0,2.1]],"j_8b":[[1365.0,2.2]],"j_8f":[[1365.0,2.2]],"jf_17":[[1430.0,1.76]],"jh_7":[[1331.0,1.95]],"jh_7a":[[1331.0,1.95]],"jh_7a2":[[1331.0,1.95]],"jh_7a_killstreak":[[1331.0,1.95]],"jh_7a_prototype":[[1331.0,1.95]],"kfir_c10_colombia":[[1460.0,2.5]],"m_346fa":[[1120.0,1.05]],"mig-17pf_hungary":[[1150.0,1.1]],"mig-19j_6a":[[1260.0,1.68]],"mig-19pt":[[1260.0,1.68]],"mig_29_9_12_germany":[[1575.0,2.35]],"mig_29_9_12_sniper":[[1575.0,2.35]],"mig_29_9_12b_hungary":[[1575.0,2.35]],"mig_29_9_12g":[[1575.0,2.35]],"mig_29_9_13":[[1575.0,2.35]],"mig_29k_india":[[1470.0,2.15]],"mig_29kr_9_41r":[[1470.0,2.15]],"mig_29m2_egypt":[[1470.0,2.15]],"mig_29m_9_15":[[1575.0,2.35]],"mig_29n":[[1575.0,2.35]],"mig_29smt_9_19":[[1575.0,2.35]],"mig_29smt_9_19_killstreak":[[1575.0,2.35]],"mig_35":[[1470.0,2.15]],"mirage_2000_5eg_mk2_greece":[[1545.0,2.35]],"mirage_2000_5f":[[1545.0,2.35]],"mirage_2000_9ead_uae":[[1545.0,2.35]],"mirage_2000c_s4":[[1545.0,2.35]],"mirage_3c":[[1460.0,2.1]],"mirage_3cj":[[1460.0,2.1]],"mirage_3e":[[1460.0,2.1]],"mirage_3s_c70_switzerland":[[1460.0,2.1]],"mirage_4000":[[1555.0,2.35]],"mirage_f1c":[[1457.0,2.2]],"mirage_f1c_200":[[1457.0,2.2]],"mirage_f1cg_greece":[[1457.0,2.2]],"mirage_f1ct":[[1457.0,2.2]],"rafale_eg_greece":[[1458.0,2.0]],"rafale_m_f3r":[[1458.0,2.0]],"saab_aj37":[[1485.0,2.1]],"saab_ajs37":[[1485.0,2.1]],"saab_ajs37_early":[[1485.0,2.1]],"saab_j35a":[[1417.0,2.3]],"saab_j35d":[[1417.0,2.3]],"saab_j35j":[[1417.0,2.3]],"saab_j35xs":[[1417.0,2.3]],"saab_ja37":[[1536.0,2.1]],"saab_ja37d":[[1536.0,2.1]],"saab_ja37di":[[1536.0,2.1]],"saab_ja37di_f21":[[1536.0,2.1]],"saab_jas39_pre_serie":[[1543.0,2.0]],"saab_jas39a":[[1543.0,2.0]],"saab_jas39c":[[1543.0,2.0]],"saab_jas39c_hungary":[[1543.0,2.0]],"saab_jas39c_south_africa":[[1543.0,2.0]],"saab_jas39c_thailand":[[1543.0,2.0]],"saab_jas39d":[[1543.0,2.0]],"saab_jas39e":[[1543.0,2.0]],"se_203":[[1045.0,0.92]],"sea_harrier_fa2":[[1463.0,1.25]],"sea_venom_faw20":[[1045.0,0.92]],"so_4050_vautour_2n":[[1166.0,1.1]],"so_4050_vautour_2n_iaf":[[1166.0,1.1]],"su_15tm":[[1365.0,2.25]],"su_27":[[1540.0,2.35]],"su_27sm":[[1540.0,2.35]],"su_30mk2v_venezuela":[[1540.0,2.1]],"su_30mkk":[[1540.0,2.1]],"su_30mkm":[[1540.0,2.1]],"su_30sm":[[1540.0,2.1]],"su_30sm2":[[1540.0,2.1]],"su_33":[[1540.0,2.35]],"su_34":[[1520.0,2.1]],"t2":[[1365.0,1.85]],"t2_early":[[1365.0,1.85]],"yak_141":[[1450.0,2.2]],"f_111a":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_111c_raaf":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_111f":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_111f_iaf_killstreak":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_111f_japan_killstreak":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_111f_killstreak":[[808.0,0.9],[1347.0,2.0],[1617.0,2.45]],"f_14a_early":[[1021.0,0.96],[1360.0,2.0],[1555.0,2.25]],"f_14a_iriaf":[[1021.0,0.96],[1360.0,2.0],[1555.0,2.25]],"f_14b":[[1021.0,0.96],[1360.0,2.0],[1555.0,2.4]],"f_14d":[[1021.0,0.96],[1360.0,2.0],[1555.0,2.4]],"f_14d_vf_11":[[1021.0,0.96],[1360.0,2.0],[1555.0,2.4]],"mig_23m":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"mig_23mf_germany":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"mig_23mf_hungary":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"mig_23ml":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"mig_23mla":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"mig_23mld":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"nt_mig_23mld":[[892.0,0.85],[1312.0,2.35],[1470.0,2.4]],"a_10a_early":[[874.0,0.8]],"a_10a_late":[[874.0,0.8]],"a_10c":[[874.0,0.8]],"a_4b":[[1167.0,1.281]],"a_4e_early":[[1167.0,1.281]],"a_4e_early_iaf":[[1167.0,1.281]],"a_4e_late_iaf":[[1167.0,1.281]],"a_4n":[[1167.0,1.281]],"a_4ptm_malaysia":[[1167.0,1.281]],"a_5c":[[1260.0,1.65]],"a_6e_tram":[[1322.0,1.07]],"a_7d":[[1254.0,1.124]],"a_7e":[[1254.0,1.124]],"a_7e_greece":[[1254.0,1.124]],"a_7e_thailand":[[1254.0,1.124]],"a_7h_greece":[[1254.0,1.124]],"a_7k":[[1254.0,1.124]],"alpha_jet_th_phase_1":[[1127.0,1.05]],"amx":[[1180.0,1.05]],"amx_a_1a_brazil":[[1180.0,1.05]],"av_8a":[[1463.0,1.25]],"av_8b_na":[[1137.0,1.1]],"av_8c":[[1463.0,1.25]],"av_8s_late_thailand":[[1463.0,1.25]],"av_8s_thailand":[[1463.0,1.25]],"buccaneer_s2":[[1181.0,1.0]],"buccaneer_s2b":[[1181.0,1.0]],"ca_27_mk32_malaysia":[[1170.0,1.2]],"ca_27_mk32_raaf":[[1170.0,1.2]],"f-100a_china":[[1361.0,1.65]],"f-100d":[[1361.0,1.65]],"f-100d_france":[[1361.0,1.65]],"f-104a":[[1555.0,2.3]],"f-104a_china":[[1555.0,2.3]],"f-4c":[[1458.0,2.45]],"f-4e":[[1458.0,2.45]],"f-4e_iaf":[[1458.0,2.45]],"f-4e_kurnass_2000":[[1458.0,2.45]],"f-4ej":[[1458.0,2.45]],"f-4ej_adtw":[[1458.0,2.45]],"f-4ej_kai":[[1458.0,2.45]],"f-4f":[[1458.0,2.45]],"f-4f_kws_lv":[[1458.0,2.45]],"f-4f_late":[[1458.0,2.45]],"f-4j":[[1458.0,2.45]],"f-4jk":[[1458.0,2.45]],"f-4k":[[1458.0,2.45]],"f-4m_fgr2":[[1458.0,2.45]],"f-4s":[[1458.0,2.45]],"f-5a":[[1458.0,1.75]],"f-5a_china":[[1458.0,1.75]],"f-5a_thailand":[[1458.0,1.75]],"f-5ag_norway":[[1458.0,1.75]],"f-5c":[[1458.0,1.75]],"f-86_cl_13b_mk6":[[1170.0,1.2]],"f-86f-40_china":[[1170.0,1.2]],"f-86f-40_japan":[[1170.0,1.2]],"f-86f-40_japan_blue_impulse":[[1170.0,1.2]],"f-86k_late":[[1187.0,1.25]],"f-86k_late_german":[[1187.0,1.25]],"f-86k_late_italy":[[1187.0,1.25]],"f-8e_fn":[[1555.0,2.1]],"f11f_1_late":[[1458.0,1.6]],"f3h-2":[[1360.0,1.65]],"f9f-8":[[1127.0,1.1]],"f_100f_china":[[1361.0,1.65]],"f_102a_late":[[1274.0,1.6]],"f_106a_1972":[[1460.0,2.1]],"f_16a_block_15_adf":[[1555.0,2.2]],"f_16a_block_15_adf_italy":[[1555.0,2.2]],"f_16d_block_40_barak_2_missile_test":[[1555.0,2.2]],"f_4e_aup_greece":[[1458.0,2.45]],"f_4e_event":[[1458.0,2.45]],"f_4f_kws_lv_wtd61":[[1458.0,2.45]],"f_6c_pakistan":[[1260.0,1.68]],"f_86em_greece":[[1118.0,1.1]],"fa_18c_finland":[[1477.0,2.1]],"ffa_p16":[[1212.0,1.0]],"fiat_g91_r1":[[1128.0,0.97]],"fiat_g91_r4":[[1128.0,0.97]],"fiat_g91_r4_german":[[1128.0,0.97]],"fiat_g91_y":[[1128.0,1.0]],"fiat_g91_ys":[[1128.0,1.0]],"fj_4b":[[1166.0,1.4]],"fj_4b_agm_12b":[[1166.0,1.4]],"fw-190f-8":[[912.0,0.83]],"harrier_gr1":[[1463.0,1.25]],"harrier_gr3":[[1463.0,1.25]],"harrier_gr7":[[1137.0,1.1]],"harrier_t10":[[1137.0,1.1]],"hawk_200":[[1115.0,1.26]],"hunter_f50_sweden":[[1193.0,1.6]],"hunter_f58_switzerland":[[1225.0,1.6]],"hunter_f58a_1971_switzerland":[[1225.0,1.6]],"hunter_f6":[[1193.0,1.6]],"hunter_f6_holland":[[1193.0,1.6]],"hunter_f9":[[1225.0,1.6]],"hunter_f9_rhodesia":[[1225.0,1.6]],"iar_93b":[[1186.0,1.09]],"j_7_mk2":[[1365.0,2.2]],"j_7d":[[1365.0,2.205]],"j_7e":[[1365.0,2.2]],"j_8f_missile_test":[[1365.0,2.2]],"jaguar_a":[[1273.0,1.5]],"jaguar_e":[[1273.0,1.5]],"jaguar_gr1":[[1273.0,1.5]],"jaguar_gr1a":[[1273.0,1.5]],"jaguar_is":[[1273.0,1.5]],"javelin_fmk9":[[1041.0,1.1]],"kfir_c2":[[1460.0,2.5]],"kfir_c7":[[1460.0,2.5]],"kfir_canard":[[1460.0,2.5]],"lightning_f53":[[1361.0,2.2]],"lightning_f6":[[1361.0,2.2]],"md_454_mystere_4a":[[1166.0,1.05]],"md_460":[[1265.0,1.47]],"md_460_saar":[[1265.0,1.47]],"md_460_sambad":[[1265.0,1.47]],"md_460_usa":[[1265.0,1.47]],"md_460_yt_cup_2019":[[1265.0,1.47]],"mig-17_cuba":[[1150.0,1.1]],"mig-17_f5":[[1150.0,1.1]],"mig-21_bis":[[1365.0,2.21]],"mig-21_bis_event":[[1365.0,2.21]],"mig-21_bis_lazur":[[1365.0,2.21]],"mig-21_bis_sau":[[1365.0,2.21]],"mig-21_bis_sau_hungary":[[1365.0,2.21]],"mig-21_bison":[[1365.0,2.21]],"mig-21_f13":[[1312.0,2.2]],"mig-21_mf":[[1365.0,2.205]],"mig-21_mf_hungary":[[1365.0,2.205]],"mig-21_pfm":[[1365.0,2.2]],"mig-21_s":[[1365.0,2.205]],"mig-21_smt":[[1365.0,2.205]],"mig-21_sps_k":[[1365.0,2.2]],"mig_21_2000_iaf":[[1365.0,2.21]],"mig_21_bis_finland":[[1365.0,2.21]],"mig_25pd":[[1320.0,3.04225]],"mig_27k":[[840.0,0.85],[1155.0,1.75],[1417.0,1.8]],"mig_27m":[[840.0,0.85],[1155.0,1.75],[1417.0,1.8]],"mig_29smt_9_19_missile_test":[[1575.0,2.35]],"mirage_2000_5ei":[[1545.0,2.35]],"mirage_2000_5f_missile_test":[[1545.0,2.35]],"mirage_2000d_r1":[[1545.0,2.35]],"mirage_2000d_rmv":[[1545.0,2.35]],"mirage_5ba":[[1460.0,2.1]],"mirage_5f":[[1460.0,2.1]],"mirage_milan":[[1460.0,2.1]],"nesher":[[1460.0,2.1]],"nf_5a_netherlands":[[1458.0,1.75]],"nt_a_10a_early":[[874.0,0.8]],"nt_a_6e_tram":[[1322.0,1.07]],"nt_a_7e":[[1254.0,1.124]],"nt_f_4e":[[1458.0,2.45]],"nt_su_24m":[[945.0,0.9],[1155.0,1.35],[1522.0,1.68]],"nt_su_25t":[[1100.0,0.87]],"saab_105g":[[1050.0,0.93]],"saab_105oe":[[1050.0,0.93]],"saab_f35_wdns":[[1417.0,2.3]],"saab_j29f":[[1102.0,0.97]],"saab_j32b":[[1160.0,1.2]],"saab_jas39c_south_africa_missile_test":[[1543.0,2.0]],"scimitar_f1":[[1322.0,1.14]],"sea_hawk_fga50_netherlands":[[1012.0,0.95]],"sea_hawk_mk100":[[1012.0,0.95]],"so_4050_vautour_2a_iaf":[[1166.0,1.1]],"so_4050_vautour_2a_israel_iaf":[[1166.0,1.1]],"so_4050_vautour_2n_late":[[1166.0,1.1]],"su_17m2":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_17m4":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22m3":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22m3_hungary":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22m4":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22m4_de_wtd61":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22m4_iriaf":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_22um3k":[[1050.0,0.95],[1155.0,0.99],[1417.0,2.15]],"su_24m":[[945.0,0.9],[1155.0,1.35],[1522.0,1.68]],"su_24m_china_killstreak":[[945.0,0.9],[1155.0,1.35],[1522.0,1.68]],"su_24m_killstreak":[[945.0,0.9],[1155.0,1.35],[1522.0,1.68]],"su_25":[[1100.0,0.87]],"su_25_558arz":[[1100.0,0.87]],"su_25k":[[1100.0,0.87]],"su_25sm3":[[1100.0,0.87]],"su_25t":[[1100.0,0.87]],"su_25tm":[[1100.0,0.87]],"super_etendard_97":[[1263.0,1.35]],"swift_f7":[[1167.0,1.05]],"tornado_adv":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_f3":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_f3_late":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_gr1":[[972.0,0.85],[1230.0,1.68],[1555.0,1.89]],"tornado_gr4":[[972.0,0.85],[1230.0,1.68],[1555.0,1.89]],"tornado_ids_de_assta1":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta1_britain_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta1_france_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta1_italy_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta1_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta1_sweden_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_assta3_sle":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_mfg":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_de_wtd61":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_it":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_it_mod95":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_it_mod95_killstreak":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"tornado_ids_it_ret8":[[972.0,0.85],[1230.0,1.68],[1555.0,2.32]],"yak-38":[[1265.0,1.5]],"yak-38m":[[1265.0,1.5]]};
const meshes = [];
function meshFor(i) {
  return (meshes[i] ??= airframeMesh(catalog[i]));
}
function profile(t, N = 192, steps = 72) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = N;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  return Array.from({ length: steps }, (_, i) => {
    let a = (i * 2 * Math.PI) / steps;
    ctx.clearRect(0, 0, N, N);
    for (const [, ps] of meshFor(t)) {
      ctx.beginPath();
      for (let [x, y, z] of ps)
        ctx.lineTo(
          N * (0.5 + 0.83 * (x * cos(a) - z * sin(a))),
          N * (0.5 - 0.83 * y),
        );
      ctx.fill();
    }
    const data = ctx.getImageData(0, 0, N, N).data;
    let n = 0;
    for (let j = 3; j < data.length; j += 4) n += data[j];
    return n / (N * N * 255);
  });
}
const curves = [];
function factor(t, angle) {
  let v = (curves[t] ??= profile(t)),
    i = ((((angle % 360) + 360) % 360) * v.length) / 360,
    k = Math.floor(i);
  return (v[k] * (1 - i + k) + v[(k + 1) % v.length] * (i - k)) / v[0];
}
function bodyArea(d, aspect, elevation = 0) {
  const [front, side, rear] = d.multipliers;
  const c = cos(aspect * D) * cos(elevation * D);
  return (
    0.0140697 *
    (d.length + d.span) ** 1.9 *
    (side + Math.abs(c) * ((c >= 0 ? front : rear) - side))
  );
}
function section(u, aspect, method, elevation = 0) {
  const d = catalog[u.t];
  if (method === "client" && d.length) return bodyArea(d, aspect, elevation);
  return u.rcs * (method === "proxy" ? factor(u.t, aspect) : 1);
}
function sweepFraction(row, f) {
  return !radarGlobals.radarScanPatternsBarsOneWay && row % 2 ? 1 - f : f;
}
function sweep(a, seconds, tx = radar(a)) {
  if (!tx || a.off) return null;
  const phase = (seconds / tx.period + a.phase) % 1,
    row = Math.floor(phase * tx.bars),
    fraction = phase * tx.bars - row;
  const x = sweepFraction(row, fraction);
  const elevation = clamp((row - (tx.bars - 1) / 2) * tx.step + (tx.centerEl || 0), ...tx.elevation);
  return { phase, row, elevation, az: (2 * x - 1) * tx.width + (tx.centerAz || 0) };
}
function reflection(tx, target, env) {
  const agl = max(0, target.y * 1000 - env.floor);
  const path = tx?.multipath;
  if (
    !tx?.groundMultipath ||
    !env.surface ||
    !path ||
    catalog[target.t].ground ||
    agl > path[2]
  )
    return { agl, echo: 0, offset: 0 };
  const [lo, x, hi, y] = path;
  const echo =
    hi === lo ? x : x + (y - x) * clamp((agl - lo) / (hi - lo), 0, 1);
  return { agl, echo, offset: 2 * agl * echo };
}
function axisGain(low, high, left, right, width, leak, scale = 1) {
  const overlap = clamp(min(high, right) - max(low, left), 0, width);
  return (overlap + (width - overlap) * leak) * scale;
}
function axisWithCuts(low, high, left, right, width, leak, cuts) {
  let sum=0;
  for(const [start,end] of cuts) {
    sum+=axisGain(low,high,left,start,width,leak);
    left=end;
  }
  return sum+axisGain(low,high,left,right,width,leak);
}
function combinedGain(range, speed, angle) {
  return angle * range * speed;
}
function velocityWindow(signal, closing, ground, elevation) {
  const raw = closing - (signal.beamRelative ? ground : 0);
  const speed = signal.absolute ? Math.abs(raw) : raw;
  const center = signal.beamRelative ? 0 : ground;
  const main =
    signal.notch > 0 &&
    elevation < signal.elevationCap &&
    Math.abs(speed - center) < signal.notch / 2;
  const zero = signal.zero > 0 && Math.abs(speed) < signal.zero / 2;
  return { speed, main, zero, center };
}
function sightLine(a, b, env, tx = radar(a)) {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    d = hypot(dx, dz),
    path = reflection(tx, b, env),
    dy = b.y - a.y - path.offset / 1000,
    az = atan2(dx, dz) / D,
    horizontal = wrap(az - a.h);
  const line = { d, dy, path, az, horizontal, bearing: horizontal };
  if (a.pitch) {
    const right = d * sin(horizontal * D),
      ahead = d * cos(horizontal * D),
      forward = ahead * cos(a.pitch) + dy * sin(a.pitch);
    line.bearing = atan2(right, forward) / D;
    line.elevation = atan2(dy * cos(a.pitch) - ahead * sin(a.pitch), hypot(forward, right)) / D;
  }
  return line;
}
function sample(a, b, method = "client", seconds = 0, env = surfaceSettings(), tx = radar(a)) {
  const { d, dy, path, az, horizontal, bearing, elevation: tilt } = sightLine(a, b, env, tx),
    dist = hypot(d, dy),
    aspect = wrap(az + 180 - b.h),
    slope = atan2(dy, d) / D,
    elevation = tilt ?? slope;
  const sigma = b.pitch && method === "client" && catalog[b.t].length
    ? bodyArea(catalog[b.t], Math.acos(clamp(cos(aspect * D) * cos(slope * D) * cos(b.pitch) - sin(slope * D) * sin(b.pitch), -1, 1)) / D)
    : section(b, aspect, method, slope);
  const reach = tx ? min(tx.cap, tx.km * (sigma / tx.ref) ** 0.25) : 0;
  const beam = sweep(a, seconds, tx);
  const own = a.v * cos((a.course == null ? horizontal : az - a.course) * D);
  const target = b.v * cos((b.course == null ? aspect : az + 180 - b.course) * D);
  const closing = (own + target) * cos(slope * D) +
    ((a.climb || 0) - (b.climb || 0)) * sin(slope * D);
  const ground = own * cos(slope * D) + (a.climb || 0) * sin(slope * D);
  const window = tx ? velocityWindow(tx, closing, ground, slope) : null;
  const speed = window?.speed;
  const shape = catalog[b.t].shape;
  let state = "等待";
  if (!tx) state = "未配置";
  else if (!beam) state = "静默";
  else if (d < 0.001) state = "垂直重叠";
  else if (
    (shape === "ground" && tx.land === false) ||
    (shape === "ship" && tx.sea === false) ||
    (!catalog[b.t].ground && tx.air === false) ||
    (tx.key === "ATM" && catalog[b.t].ground) ||
    (tx.key === "GTM" && !catalog[b.t].ground)
  )
    state = "模式外";
  else if (Math.abs(bearing - (tx.centerAz || 0)) > tx.width) state = "方位外";
  else if (tx.doppler && (speed < tx.doppler[0] || speed > tx.doppler[1]))
    state = "速度外";
  else if (dist < tx.minRange) state = "近界内";
  else if (dist > min(tx.maxRange, reach)) state = "超距";
  else if (
    Math.abs(elevation - clamp(elevation, ...tx.elevation)) > tx.beam[1] ||
    Math.abs(
      elevation - (tx.elevation[0] === tx.elevation[1] ? tx.elevation[0] : (tx.centerEl || 0)),
    ) >
      ((tx.bars - 1) * tx.step) / 2 + tx.beam[1]
  )
    state = "俯仰外";
  else if (
    Math.abs(wrap(bearing - beam.az)) <= tx.beam[0] &&
    Math.abs(elevation - beam.elevation) <= tx.beam[1]
  )
    state = "扫中";
  return {
    closing,
    ground,
    window,
    path,
    dist,
    bearing,
    aspect,
    elevation,
    slope,
    sigma,
    reach,
    state,
    beam,
  };
}
function observe(a, b, method, seconds) {
  const now = sample(at(a, seconds), at(b, seconds), method, seconds);
  if (!now.beam || !["等待", "扫中"].includes(now.state)) return now;
  if (now.state === "扫中") return { ...now, age: 0 };
  const tx = radar(a),
    stride = tx.period / tx.bars;
  const pass = Math.floor((seconds + a.phase * tx.period) / stride);
  for (let n = pass; n >= pass - tx.bars; n--) {
    let when = seconds;
    for (let k = 0; k < 3; k++) {
      const x = at(a, when),
        y = at(b, when);
      const f = clamp(
        (wrap(atan2(y.x - x.x, y.z - x.z) / D - x.h) / tx.width + 1) / 2,
        0,
        1,
      );
      when =
        (n + sweepFraction(((n % tx.bars) + tx.bars) % tx.bars, f)) * stride -
        a.phase * tx.period;
    }
    if (when < 0 || when > seconds || seconds - when > tx.period) continue;
    if (sample(at(a, when), at(b, when), method, when).state === "扫中")
      return { ...now, age: seconds - when };
  }
  return now;
}

function hangarAircraft(code) {
  const row = hangarProfiles[code];
  if (!Array.isArray(row)) return null;
  const [length,span,type,engines,swept,radarName]=row;
  const id=code.replace(/[-_]/g,"");
  const shape=type!=="jet"?type:/^f117/.test(id)?"nighthawk":/^f35/.test(id)?"lightning":
    /^j35/.test(id)?"falcon":/^f15/.test(id)?"eagle":
    /^(ef2000|rafale|jas39|j10)/.test(id)?"canard":
    /^(mirage|mig21|j7)/.test(id)?"delta":engines>1?"twin":"single";
  const geometry=airframeMesh({length:type==="heli"?0:length,span,shape,engines});
  return {length,span,swept,shape,radarName,canCompare:!!wingLimits[code], draw(canvas,yaw,tilt){
    const ctx=canvas.getContext("2d");
    const dpr=Math.min(2,devicePixelRatio);
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(!width||!height)return;
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    ctx.scale(dpr,dpr);
    ctx.translate(width/2,height/2);
    const c=cos(yaw),s=sin(yaw),u=sin(tilt),v=cos(tilt);
    const faces=geometry.map(([light,points])=>{
      let depth=0;
      const poly=points.map(([x,y,z])=>{
        const f=z*c-x*s;
        depth+=y*u-f*v;
        return [x*c+z*s,-y*v-f*u];
      });
      return {poly,light,z:depth/points.length};
    }).sort((a,b)=>a.z-b.z);
    const all=faces.flatMap(f=>f.poly),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]);
    const scale=.84*min(width/(max(...xs)-min(...xs)),height/(max(...ys)-min(...ys)));
    ctx.scale(scale,scale);
    ctx.translate(-(max(...xs)+min(...xs))/2,-(max(...ys)+min(...ys))/2);
    ctx.lineJoin="round";ctx.lineWidth=.55/scale;
    for(const {poly,light} of faces){
      ctx.fillStyle="hsl(185 32% "+(light*.82+14)+"%)";
      ctx.strokeStyle=width<120?ctx.fillStyle:"#16344380";
      ctx.beginPath();
      for(const [x,y] of poly)ctx.lineTo(x,y);
      ctx.closePath();
      ctx.fill();ctx.stroke();
    }
  }};
}
