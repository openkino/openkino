import type { CodeDraft, CodeDraftElement } from "./code-draft";

/** Hand-authored, editable art direction. No downloaded artwork or generated bitmap. */
export function editorialCodeDraft(animated = false): CodeDraft {
  const ink = "#243d35",
    paper = "#f5f0e5",
    rust = "#af503a";
  const elements: CodeDraftElement[] = [];
  const add = (element: CodeDraftElement, beat?: number) => {
    if (animated && beat !== undefined) {
      element.keyframes = [
        { time: 0, opacity: 0 },
        ...(beat > 0 ? [{ time: beat, opacity: 0 }] : []),
        { time: beat + 0.8, opacity: element.opacity ?? 1, easing: "ease-out" },
      ];
    }
    elements.push(element);
  };
  const rect = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fill: string,
    extra: Partial<CodeDraftElement> = {},
    beat?: number,
  ) => add({ id, kind: "rect", x, y, width, height, fill, ...extra }, beat);
  const text = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    value: string,
    size: number,
    extra: Partial<CodeDraftElement> = {},
    beat?: number,
  ) => add({ id, kind: "text", x, y, width, height, text: value, fontSize: size, fill: ink, ...extra }, beat);
  const path = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    d: string,
    fill: string,
    extra: Partial<CodeDraftElement> = {},
    beat?: number,
  ) => add({ id, kind: "path", x, y, width, height, d, fill, ...extra }, beat);
  const ellipse = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fill: string,
    extra: Partial<CodeDraftElement> = {},
    beat?: number,
  ) => add({ id, kind: "ellipse", x, y, width, height, fill, ...extra }, beat);

  rect("top-rule", 64, 66, 1312, 1, "#b6b5a5");
  text("studio", 64, 30, 480, 28, "F O R M   S T U D I O   /   V I S U A L   S T U D I E S", 13, {
    fontFamily: "monospace",
  });
  text("edition", 1190, 30, 186, 28, "VOL. 01   —   2026", 13, { fontFamily: "monospace", align: "end" });
  text("eyebrow", 67, 144, 500, 30, "BOTANICAL OBJECTS / A COMPOSITION IN THREE ACTS", 12, {
    fontFamily: "monospace",
    fill: rust,
  });
  text("title", 58, 202, 675, 284, "Form\n& Field", 113, { fontFamily: "serif" });
  rect("editorial-divider", 69, 512, 44, 2, rust);
  text("description", 69, 549, 620, 83, "A quiet study of light, shape\nand the spaces in between.", 27, {
    fontFamily: "serif",
  });
  text("chinese", 69, 654, 570, 42, "让构图、光影与材质先有答案。", 22, { fill: "#627367" }, 4.2);
  text(
    "side-note",
    70,
    758,
    580,
    52,
    "01 / COMPOSITION     02 / MATERIAL     03 / MOTION",
    11,
    { fontFamily: "monospace", fill: "#627367" },
    4.5,
  );

  // A sunlit architectural niche; its geometry gives the still life a coherent space.
  path(
    "niche-frame",
    772,
    130,
    590,
    631,
    "M 18 622 L 18 272 C 18 124 128 18 288 18 C 448 18 558 124 558 272 L 558 622 Z",
    "#dfcfb6",
    {},
    0.15,
  );
  path(
    "niche-interior",
    797,
    153,
    543,
    607,
    "M 16 606 L 16 258 C 16 113 118 17 266 17 C 414 17 516 113 516 258 L 516 606 Z",
    "#e2b397",
    { gradient: { from: "#eed3b2", to: "#c98667", vertical: true } },
    0.3,
  );
  path(
    "sunlight",
    813,
    171,
    510,
    588,
    "M 0 360 L 191 0 C 240 0 288 17 328 42 L 41 588 L 0 588 Z",
    "#fff5d0",
    { opacity: 0.38 },
    1.05,
  );
  path("light-edge", 813, 171, 510, 588, "M 339 49 L 71 588 L 83 588 L 350 57 Z", "#fff2cf", { opacity: 0.22 }, 1.1);
  path(
    "window-line",
    813,
    171,
    510,
    588,
    "M 254 5 L 254 587 M 24 253 L 485 253",
    "none",
    { stroke: "#a77355", strokeWidth: 2, opacity: 0.28 },
    1.15,
  );
  path("ground-shadow", 765, 715, 615, 85, "M 25 5 L 460 5 L 597 57 L 169 73 Z", "#d9c6ad", {}, 1.2);
  path("table-top", 774, 712, 590, 82, "M 9 7 L 443 7 L 574 49 L 137 49 Z", "#e8d7bd", {}, 1.35);
  path("table-front", 774, 760, 590, 67, "M 137 1 L 574 1 L 574 46 L 137 46 Z", "#cab69c", {}, 1.35);
  path("table-side", 774, 718, 590, 110, "M 9 1 L 137 43 L 137 88 L 9 46 Z", "#b7a58d", {}, 1.35);
  path("table-light", 774, 760, 590, 15, "M 138 1 L 572 1", "none", { stroke: "#f9eedb", strokeWidth: 2 }, 1.4);

  // Stems and leaves use separate editable paths, with veins following their curvature.
  const foliage = [
    {
      id: "left",
      d: "M 198 336 C 159 230 60 209 33 88 C 122 74 201 144 198 336 Z",
      vein: "M 198 336 C 157 224 87 171 54 107",
      fill: "#395d47",
    },
    {
      id: "upper",
      d: "M 206 295 C 140 210 143 101 205 26 C 257 103 265 219 206 295 Z",
      vein: "M 207 293 C 205 215 188 107 205 47",
      fill: "#536e4b",
    },
    {
      id: "right",
      d: "M 221 327 C 222 204 296 133 389 143 C 374 244 302 314 221 327 Z",
      vein: "M 221 327 C 276 249 320 206 372 160",
      fill: "#264b3c",
    },
    {
      id: "front",
      d: "M 200 351 C 123 348 67 302 72 228 C 156 235 203 279 200 351 Z",
      vein: "M 200 351 C 161 301 120 275 85 242",
      fill: "#6f8052",
    },
    {
      id: "small",
      d: "M 219 354 C 275 272 332 259 367 287 C 325 356 269 371 219 354 Z",
      vein: "M 219 354 C 270 330 317 309 350 292",
      fill: "#496d50",
    },
  ];
  // A fine contour arrives first, then the material, as a deliberate motion sequence.
  foliage.forEach((leaf, i) => {
    path(`leaf-outline-${leaf.id}`, 859, 168, 418, 393, leaf.d, "none", {
      stroke: "#65765b",
      strokeWidth: 1.5,
      ...(animated
        ? {
            keyframes: [
              { time: 0, reveal: 0 },
              { time: 0.8 + i * 0.13, reveal: 1, easing: "ease-in-out" },
            ],
          }
        : {}),
    });
    path(`leaf-${leaf.id}`, 859, 168, 418, 393, leaf.d, leaf.fill, {}, 2 + i * 0.13);
    path(
      `vein-${leaf.id}`,
      859,
      168,
      418,
      393,
      leaf.vein,
      "none",
      { stroke: "#b8bb88", strokeWidth: 1.1, opacity: 0.65 },
      2.4 + i * 0.13,
    );
  });
  path(
    "stems",
    859,
    168,
    418,
    405,
    "M 205 398 C 189 318 182 302 166 251 M 208 398 C 203 319 208 269 207 233 M 212 398 C 223 309 259 277 289 230",
    "none",
    { stroke: "#526140", strokeWidth: 4 },
    2.3,
  );
  if (animated) {
    // Keep the objects grounded during the sketch phase, before their fills arrive.
    path(
      "stems-construction",
      859,
      168,
      418,
      393,
      "M 205 370 C 195 327 182 302 166 251 M 208 370 C 203 319 208 269 207 233 M 212 370 C 223 309 259 277 289 230",
      "none",
      {
        stroke: "#65765b",
        strokeWidth: 1.5,
        keyframes: [
          { time: 0, reveal: 0, opacity: 1 },
          { time: 1.25, reveal: 1, easing: "ease-in-out" },
          { time: 2.7, opacity: 1 },
          { time: 3.2, opacity: 0 },
        ],
      },
    );
    path("vase-construction", 966, 518, 193, 213, editorialVase("clay")[0].d!, "none", {
      stroke: "#65765b",
      strokeWidth: 1.5,
      keyframes: [
        { time: 0, reveal: 0, opacity: 1 },
        { time: 1.2, reveal: 1, easing: "ease-in-out" },
        { time: 3.4, opacity: 1 },
        { time: 3.8, opacity: 0 },
      ],
    });
    ellipse("vase-mouth-construction", 1026, 531, 71, 17, "none", {
      stroke: "#65765b",
      strokeWidth: 1,
      keyframes: [
        { time: 0, opacity: 0 },
        { time: 0.6, opacity: 0 },
        { time: 1.2, opacity: 1 },
        { time: 3.4, opacity: 1 },
        { time: 3.8, opacity: 0 },
      ],
    });
  }
  ellipse("vase-shadow", 952, 708, 225, 24, "#80664b", { opacity: 0.17 }, 1.6);
  editorialVase("clay").forEach(layer => add(layer, layer.id.includes("rib") ? 3.1 : 2.7));
  // A second object provides scale and balances the tall foliage.
  if (animated) {
    path(
      "bowl-construction",
      1171,
      681,
      138,
      80,
      "M 8 26 C 8 3 130 3 130 26 C 124 61 102 75 69 75 C 36 75 14 61 8 26 Z",
      "none",
      {
        stroke: "#65765b",
        strokeWidth: 1,
        keyframes: [
          { time: 0, reveal: 0, opacity: 1 },
          { time: 0.5, reveal: 0 },
          { time: 1.5, reveal: 1, easing: "ease-in-out" },
          { time: 3.8, opacity: 1 },
          { time: 4.2, opacity: 0 },
        ],
      },
    );
  }
  ellipse("bowl-shadow", 1171, 745, 129, 14, "#80664b", { opacity: 0.19 }, 3.25);
  path(
    "bowl-body",
    1171,
    681,
    138,
    80,
    "M 8 26 C 14 61 36 75 69 75 C 102 75 124 61 130 26 Z",
    "#ae533d",
    { gradient: { from: "#cb7455", to: "#8f3c2d" } },
    3.25,
  );
  ellipse("bowl-rim", 1179, 684, 122, 46, "#d89974", {}, 3.4);
  ellipse(
    "bowl-inside",
    1188,
    690,
    104,
    31,
    "#8e4937",
    { gradient: { from: "#ba7050", to: "#804032", vertical: true } },
    3.45,
  );
  ellipse("fruit", 1213, 675, 45, 44, "#d4a242", { gradient: { from: "#edc368", to: "#b58732" } }, 3.65);
  path("fruit-stem", 1230, 667, 22, 21, "M 8 17 C 8 9 13 4 17 4", "none", { stroke: "#4e6541", strokeWidth: 2.5 }, 3.7);
  ellipse("fruit-glint", 1221, 682, 9, 5, "#f6dc9b", { opacity: 0.7 }, 3.75);
  path("annotation", 812, 491, 171, 40, "M 0 15 L 101 15 L 153 32", "none", { stroke: "#7b7e67", strokeWidth: 1 }, 4.1);
  text(
    "material-label",
    819,
    461,
    175,
    26,
    "01  /  RIBBED CERAMIC",
    10,
    { fontFamily: "monospace", fill: "#60725d" },
    4.15,
  );
  rect("bottom-rule", 64, 835, 1312, 1, "#b6b5a5");
  text("bottom-left", 64, 854, 820, 26, "EDITABLE VECTOR STUDY  /  LIGHT · FORM · MATERIAL", 12, {
    fontFamily: "monospace",
    fill: "#697367",
  });
  text("bottom-right", 1160, 852, 216, 26, "A STUDY, NOT A RUSH.", 12, { fontFamily: "serif", align: "end" });
  if (animated) {
    ["01 / DRAW THE FORM", "02 / ADD THE MATERIAL", "03 / HOLD THE COMPOSITION"].forEach((label, i) => {
      text(`motion-act-${i}`, 813, 92, 550, 26, label, 11, {
        fontFamily: "monospace",
        fill: rust,
        start: [0, 2, 4.8][i],
        end: [1.99, 4.79, 8][i],
      });
    });
  }
  return { version: 1, width: 1440, height: 900, duration: animated ? 8 : 0, fps: 30, background: paper, elements };
}

/** Identical geometry and illumination; only the ceramic glaze is changed. */
export function editorialVase(material: "clay" | "blue"): CodeDraftElement[] {
  const blue = material === "blue";
  const elements: CodeDraftElement[] = [];
  const body =
    "M 64 20 C 64 49 23 57 20 95 C 16 139 33 180 54 192 C 78 202 113 202 137 192 C 158 180 175 139 171 95 C 168 57 127 49 127 20 Z";
  elements.push({
    id: "vase-body",
    kind: "path",
    x: 966,
    y: 518,
    width: 193,
    height: 213,
    d: body,
    fill: blue ? "#3e6d81" : "#bf9363",
    gradient: { from: blue ? "#8eafb2" : "#eed6ae", to: blue ? "#204d65" : "#a87549" },
  });
  for (let i = 0; i < 11; i++) {
    const neck = 65 + i * 6.1,
      shoulder = 25 + i * 13.6,
      base = 54 + i * 8.25;
    elements.push({
      id: `vase-rib-${i}`,
      kind: "path",
      x: 966,
      y: 518,
      width: 193,
      height: 213,
      d: `M ${neck.toFixed(1)} 24 C ${neck.toFixed(1)} 52 ${shoulder.toFixed(1)} 58 ${shoulder.toFixed(1)} 99 C ${shoulder.toFixed(1)} 145 ${base.toFixed(1)} 184 ${base.toFixed(1)} 192`,
      fill: "none",
      stroke: blue ? "#c1d4cb" : "#fff0ce",
      strokeWidth: 2,
      opacity: blue ? 0.28 : 0.38,
    });
  }
  elements.push({
    id: "vase-lip",
    kind: "ellipse",
    x: 1026,
    y: 531,
    width: 71,
    height: 17,
    fill: blue ? "#779ea2" : "#ead0a5",
  });
  elements.push({
    id: "vase-opening",
    kind: "ellipse",
    x: 1032,
    y: 535,
    width: 59,
    height: 8,
    fill: blue ? "#203f4b" : "#7c603e",
  });
  // Reconstruct the two stems in front of the mouth so the replacement does not erase them.
  elements.push({
    id: "vase-stem-front",
    kind: "path",
    x: 1029,
    y: 514,
    width: 65,
    height: 32,
    d: "M 31 25 L 29 2 M 39 25 L 42 2",
    fill: "none",
    stroke: "#526140",
    strokeWidth: 3,
  });
  return elements;
}
