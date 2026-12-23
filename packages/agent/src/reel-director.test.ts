import assert from "node:assert/strict";
import { test } from "node:test";
import { effectPlan, OUTPUTS, UPLOADS } from "./effects.ts";
import { DIRECTOR_CENTS, DIRECTOR_SYSTEM, directorBudgetCents, directorTask, readDirectorTempo } from "./reel-director.ts";
import { MONTAGE_CEILING } from "./credits.ts";
import { EUR_PER_CREDIT_SPENT } from "./margin.ts";
import { editPlanSchema } from "./schemas.ts";

const input = {
  request: "Un Reel calme sur le studio",
  studio: { name: "Atelier Nord", business: "studio de Pilates", facts: ["ouvert le samedi"], tone: null },
  brand: { colors: ["#111111"], fonts: ["Inter"] },
  files: [
    { name: "video1.mov", kind: "video" as const, seconds: 22, about: "la salle vide" },
    { name: "photo1.jpg", kind: "photo" as const },
  ],
  models: ["hand.task"],
  budgetUsd: 1.7,
};

test("the director: her footage stays as filmed, whatever the example looks like", () => {
  assert.match(DIRECTOR_SYSTEM, /Their footage stays as they filmed it/);
  assert.match(DIRECTOR_SYSTEM, /Do not copy its colours or its light/);
  // Short: it decides, it is not given a rule for each case.
  assert.ok(DIRECTOR_SYSTEM.length < 5000);
});

test("the director's task: its files, no example nor voice unless there is one, the tempo of its music", () => {
  const task = directorTask(input);
  assert.ok(task.includes(`${UPLOADS}/video1.mov (video, 22 s, la salle vide)`));
  assert.ok(task.includes(`${OUTPUTS}/tempo.json`));
  assert.doesNotMatch(task, /The Reel they love|voice-over|correction/);
  const copy = { model: "modele.mp4", cuts: [1.4, 2.63], duration: 15.2, font: null, drawing: null, cutouts: [] };
  const free = directorTask({ ...input, copy });
  assert.match(free, /modele\.mp4/);
  assert.doesNotMatch(free, /keep these cut times/);
  // Its own sound added in Instagram: its cuts to the frame, and no music to cut on.
  const kept = directorTask({ ...input, copy, keepsSound: true });
  assert.match(kept, /keep these cut times/);
  assert.doesNotMatch(kept, /tempo\.json/);
  const spoken = directorTask({ ...input, files: [{ ...input.files[0]!, words: "video1.mots.json" }] });
  assert.match(spoken, /video1\.mots\.json/);
  assert.match(spoken, /Keep the voice of whoever speaks/);
  assert.match(directorTask({ ...input, previous: { name: "avant.mp4", kit: true } }), /This is a correction/);
});

test("the director's spending limit never passes what the quote can charge, the margin kept", () => {
  const usdToEur = 0.92;
  assert.equal(directorBudgetCents({ correction: false, ceiling: MONTAGE_CEILING.rapide, usdToEur }), DIRECTOR_CENTS.reel);
  assert.equal(directorBudgetCents({ correction: true, ceiling: MONTAGE_CEILING.correction, usdToEur }), DIRECTOR_CENTS.fix);
  const small = directorBudgetCents({ correction: false, ceiling: 8, usdToEur });
  assert.ok(small < DIRECTOR_CENTS.reel && (small / 100) * usdToEur <= 8 * EUR_PER_CREDIT_SPENT);
});

test("the director's Reel: a finished video, its music composed at the tempo it cut on", () => {
  assert.equal(readDirectorTempo('{"bpm": 84}'), 84);
  for (const bad of [null, "", "84", '{"bpm": 300}', '{"bpm": "x"}', "null"]) assert.equal(readDirectorTempo(bad), undefined);
  const plan = editPlanSchema.parse(effectPlan({ by: "director", tempo: 84, mediaId: "11111111-1111-4111-8111-111111111111", seconds: 12, session: "sesn_1" }));
  assert.equal(plan.baked?.by, "director");
  assert.equal(plan.tempo, 84);
});
