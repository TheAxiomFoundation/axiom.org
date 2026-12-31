// What the page says over each beat: one title (the kicker is kept as
// data, not shown). Each title is a sentence that says who does what, so
// the eight read as a process where a phone lists them with no pictures.
// They quote no registry numbers, so they carry no snapshot date, and they
// claim no human review and no blanket "verified". The fifth says a rule
// names its source: some rules' sources are an agency page or a step of
// our own, so no title says every rule cites a provision.
// The fourth says we encode "the law": not every rule has a comparison
// behind it, so no title puts "each rule" next to the checks.

// The timeline, in beats. Progress P runs 0..TOTAL across the scenes;
// each scene's own motion runs over its span, and the last OVERLAP of it
// is shared with the next scene, both moving, while one dissolves into
// the other. The opening shot (shelf to page to corpus) is one scene.
// long enough that every hand-over between scenes reads as one motion
export const OVERLAP = 0.55;
// the encode loop gets the most room after the opening: its light moves
// through four gates and round the loop, slowly
export const SPANS = [6.05, 3.0, 1.4, 1.4, 1.4, 1.3];
// the end of each scene where its motion is done and the reader can look
// (the camera keeps drifting); the opening holds on the corpus address
// the encode loop rests a moment once every gate is lit
export const HOLDS = [0.3, 0.55, 0.3, 0.3, 0.3, 0.3];
export const TOTAL = SPANS.reduce((a, b) => a + b, 0);
export const SCENE_START = SPANS.map((_, i) => SPANS.slice(0, i).reduce((a, b) => a + b, 0));
// where caption j takes over: the middle of each cut. Captions 2 and 3
// come up inside the opening shot: as the cover opens, and as the camera
// comes down over the corpus
export const captionCut = (j: number) =>
  j === 0 ? -1 : j === 1 ? 0.95 : j === 2 ? 4.2 : SCENE_START[j - 2] - OVERLAP / 2;
// the caption on screen at P
export const captionAt = (P: number) => {
  for (let j = CAPTIONS.length - 1; j > 0; j--) if (P >= captionCut(j)) return j;
  return 0;
};

export const CAPTIONS: Array<{ kicker: string; title: string }> = [
  { kicker: "1 / 8 · Off the shelf", title: "We start with the law as published." },
  { kicker: "2 / 8 · The law, as published", title: "We keep the official text, word for word." },
  { kicker: "3 / 8 · The corpus", title: "We give every provision its own address." },
  { kicker: "4 / 8 · Encode and check", title: "We encode the law with AI, then run deterministic checks and transparent validation." },
  { kicker: "5 / 8 · Cited code", title: "Every rule names its source." },
  { kicker: "6 / 8 · The graph", title: "A program\u2019s rules run together as one graph." },
  { kicker: "7 / 8 · At scale", title: "We repeat the process, program by program and state by state." },
  { kicker: "8 / 8 · Every system", title: "One set of rules serves every kind of tool." },
];

// the whole story in words, for the canvas that draws it
export const STORY_LABEL =
  "From a law book to running code: Title 7 comes off the shelf, its pages become data, section 2017(a) is encoded and checked, each value cites its words, the rules form a graph that computes $182 for test case 1, the registry comes into view, and one source powers every kind of tool.";
