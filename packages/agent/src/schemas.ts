import { z } from "zod";
import { adjustSchema, clipBlurSchema, photoEditSchema } from "./retouch.ts";
import { listFields, LOOK_FONT, savedLookSchema, textLookSchema } from "./text-look.ts";
import { brandSignatureSchema } from "./signature.ts";
import { styleSampleSchema } from "./moodboard.ts";
import { voiceSettingSchema } from "./voice-over.ts";
import { REEL_EFFECTS, reelLookSchema } from "./looks.ts";
import { musicShapeSchema } from "./music-shape.ts";
import { COLOUR_MODES, shotToneSchema } from "./shot-tone.ts";

// Mirrors the Postgres enums in supabase/migrations.
export const postStatusSchema = z.enum([
  "planned",
  "content_requested",
  "media_received",
  "draft",
  "validated",
  "scheduled",
  "published",
  "measured",
  "skipped",
  "failed",
]);
export type PostStatus = z.infer<typeof postStatusSchema>;

export const postKindSchema = z.enum(["reel", "post", "carousel", "story"]);

/** A Reel's cover, in the grid and on Instagram: a frame of the video (seconds) or a photo of the library. */
export const postCoverSchema = z.union([z.object({ at: z.number().min(0).max(180) }), z.object({ media_id: z.string().uuid() })]);
export type PostCover = z.infer<typeof postCoverSchema>;

/** The frame shown when none was chosen: past the first animation's empty start, on the hook. */
export const DEFAULT_COVER_SECONDS = 1.2;
export type PostKind = z.infer<typeof postKindSchema>;

export const platformSchema = z.enum(["instagram", "tiktok"]);
export type Platform = z.infer<typeof platformSchema>;

/** Fixed reaction vocabulary: 👍 received, 🔥 great content, ✅ published. */
/** Fauve's reactions: 👍 reçu, 🔥 super contenu, ✅ publié by default; the others when the moment (or the manager) asks for it. */
export const reactionSchema = z.enum(["👍", "🔥", "✅", "😊", "❤️", "😂", "🙏", "🎉", "👀", "⏳"]);

/** Buttons and cards under one of Fauve's messages (reply_with). */
export const replyExtrasSchema = z.object({
  /** Edith's message puts a post's plan to her (reply_with plan). */
  plan: z.boolean().optional(),
  /**
   * That plan's sound, for a Reel: with a voice over (true) or not (false). Her « C'est parti » launches the plan as shown,
   * this sound included, unless her own words since say otherwise (validatedPlanVoice); set by reply_with, not by the model.
   */
  plan_voice: z.boolean().optional(),
  /** The model of Edith's that plan was written in (its key, picked before the plan: « modèle d'abord »); set by reply_with, not by the model. */
  house: z.string().max(40).optional(),
  options: z.array(z.string().trim().min(1).max(24)).min(2).max(6).optional(),
  posts: z.array(z.uuid()).max(4).optional(),
  grid: z.boolean().optional(),
  /** A drop zone for photos or videos under the message (app only). */
  upload: z.enum(["video", "photo", "any"]).optional(),
  /** A picker of the studio's library: she ticks files, they come back as media_id (a card in the app, a page behind a button on WhatsApp, media-pick.ts). */
  pick_media: z.enum(["video", "photo", "any"]).optional(),
  /** The card of an onboarding step under the message (app only). */
  step_card: z.enum(["website", "style", "rhythm", "connect", "first_post"]).optional(),
  /** A montage under way, shown as a card that follows its steps (set by the montage tools, not by the model). */
  quote: z.uuid().optional(),
  /**
   * WhatsApp: a page of the app behind a button under the message (« Voir la publication »), set by
   * the link tools, not by the model; its one-time sign-in link is made when the message is sent.
   */
  link: z
    .object({ path: z.string().startsWith("/").max(200), label: z.string().min(1).max(20), purpose: z.enum(["open_post", "connect_social", "upload", "voice", "billing", "ideas", "pick"]) })
    .optional(),
  /** WhatsApp: a line under each answer of its list (« Harry Styles · Top 50 n° 1 »), by the answer's text; set by find_sound, not by the model. */
  option_notes: z.record(z.string().max(24), z.string().max(72)).optional(),
  /** WhatsApp: a Reel in Instagram behind a button under the message (« Écouter le son »); set by find_sound, not by the model. */
  listen: z.object({ url: z.string().url().startsWith("https://www.instagram.com/").max(300), label: z.string().min(1).max(20) }).optional(),
  /** What kind of message it is, kept in its payload (« daily_cap », « nudge »…), set by the code, not by the model. */
  kind: z.string().max(40).optional(),
});
export type ReplyExtras = z.infer<typeof replyExtrasSchema>;
export type Reaction = z.infer<typeof reactionSchema>;

// ---------------------------------------------------------------------------
// Edit plan: Claude decides, the render worker executes.
// ---------------------------------------------------------------------------

/**
 * The camera's move on a shot, as an editor would add it: in (slow push-in), out
 * (slow pull-out), left / right (slow pan), punch (a tighter crop held, for a jump
 * cut on the beat). none: the shot as filmed.
 */
export const CAMERA_MOVES = ["none", "in", "out", "left", "right", "punch"] as const;
export const cameraMoveSchema = z.enum(CAMERA_MOVES);
export type CameraMove = z.infer<typeof cameraMoveSchema>;

/** Speeds a shot may play at: 0.5 for slow motion on a gesture, up to 2 to speed through a long one. */
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;

export const editPlanSegmentSchema = z.object({
  clip_id: z.string().min(1),
  in: z.number().min(0),
  out: z.number().positive(),
  /** Old plans: « light » is a slow push-in (move « in »). */
  zoom: z.enum(["none", "light"]).default("none"),
  /** The camera's move on this shot (default: from `zoom`). */
  move: cameraMoveSchema.optional(),
  /** Playback speed: 1 as filmed, 0.5 slow motion, up to 2 faster. `in` and `out` stay times of the clip. */
  speed: z.number().min(MIN_SPEED).max(MAX_SPEED).optional(),
  /** Light and colour of the clip (retouch). */
  adjust: adjustSchema.optional(),
  /** Zones blurred over the clip (faces, plates…), tracked in time. */
  blur: clipBlurSchema.optional(),
  /** A photo in a Reel: its retouch and blurred zones (as on a carousel slide). */
  photo: photoEditSchema.optional(),
  /** The Reel's one signature transition into this shot (punch: a short zoom that settles; wipe: a panel in the brand colour sweeps away). At most one per Reel. */
  accent: z.enum(["punch", "wipe"]).optional(),
  /** Older plans: where the subtitles sat while this shot played (now one row for the whole Reel, the plan's `subtitle_y`). */
  subtitle_y: z.number().min(0.1).max(0.8).optional(),
  /**
   * A speed ramp on a shot in slow motion, set by the engine (finish.ts, `speedRamp`): the shot plays
   * as filmed, eases into slow motion around its gesture (`at`, a time of the clip, for `hold` seconds
   * of the clip) and back out, in the same time on screen as the slow motion the editor asked for over
   * `asked` (its in and out, shown to it again for a correction).
   */
  ramp: z
    .object({ at: z.number().min(0), hold: z.number().positive().max(5), asked: z.tuple([z.number().min(0), z.number().positive()]) })
    .optional(),
  /**
   * A piece of a passage where someone speaks, cut by the engine (speech.ts: its « euh » and long pauses
   * out): the passage as the editor wrote it, its in, out and move, so the cuts can be undone
   * (`finish.cuts` off, and what a correction shows the editor).
   */
  jump: z.object({ in: z.number().min(0), out: z.number().positive(), move: cameraMoveSchema.optional() }).optional(),
  /**
   * A shot laid beside the others, on the same moment (a split screen's other half: two passages at once, each at its
   * own speed): it starts `at` seconds into the Reel, whatever the shots before it, and adds nothing to its length (its
   * time is counted once). Only a composition draws it (Footage, Subject…); the plain montage and the ffmpeg engine play
   * the main line without it. Set by the engine from a montage skill's timeline (SkillShot.beside), never by the editor.
   */
  beside: z.object({ at: z.number().min(0).max(90) }).optional(),
  /**
   * Its own sound kept in the mix (a montage skill's shot whose passage is heard: the metro under its title, a tram going
   * by), the music stepping back under it, at its own pace only. Set by the engine from a skill's timeline (SkillShot.sound),
   * never by the editor nor the browser.
   */
  sound: z.boolean().optional(),
  /**
   * Its light and colour as the render workshop read them on its passage (shot-tone.ts, tone_read.mjs), before its first
   * render: every shot of the Reel is brought to the same light from them. Set by the engine, never by the editor.
   */
  tone: shotToneSchema.optional(),
  /** She wants this shot's colours as filmed (Edith's set_finish colour « off » on its scene): no correction on it. */
  keep_colour: z.boolean().optional(),
});

/**
 * How what is said is written on the Reel (lot 7, Tristan's references of creators talking to camera): native (the apps'
 * own captions, two or three words in one place), kinetic (each phrase placed around the person, its strong word big in
 * another face, the faces changing), stickers (each word on a small paper label near the person).
 */
export const CAPTION_STYLES = ["native", "kinetic", "stickers"] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

/**
 * The finishing touches the engine adds to a Reel by itself, each one hers to change (Edith's
 * set_finish; her defaults for every Reel in her profile): the sound of what is said (cleaned when
 * noisy, always, or as recorded), the sound of her videos (only where someone speaks, all along, or
 * none), the « euh » and silences cut, the speed ramps, the photos in relief, the steadied videos, how what is said is written.
 * Absent: « auto » (and « speech » for the sound of her videos).
 */
export const reelFinishSchema = z.object({
  /** How what is said is written (CAPTION_STYLES), set by her for this Reel or all of them; over the editor's choice. */
  captions: z.enum(CAPTION_STYLES).optional(),
  /** voice: only the voice, the music and noise behind it removed (ElevenLabs' voice isolator), even where it was not noisy. */
  sound: z.enum(["auto", "clean", "voice", "original"]).optional(),
  video_sound: z.enum(["speech", "all", "none"]).optional(),
  cuts: z.enum(["auto", "off"]).optional(),
  ramp: z.enum(["auto", "off"]).optional(),
  relief: z.enum(["auto", "off"]).optional(),
  steady: z.enum(["auto", "off"]).optional(),
  /**
   * Its colours (shot-tone.ts), as filmed unless asked: auto, every shot brought to the same light and a light finish (highlights pulled, a
   * small glow); natural, the shots matched without the finish (« couleurs naturelles »); off, as filmed (« sans
   * retouche des couleurs »: no correction, no grade of the engine; a look she asked for stays).
   */
  colour: z.enum(COLOUR_MODES).optional(),
});
export type ReelFinish = z.infer<typeof reelFinishSchema>;

/** How what is said is written on a Reel: her finish first, then the editor's choice; the apps' own captions are the default (undefined). */
export function captionStyle(plan: { captions?: CaptionStyle; finish?: ReelFinish }): Exclude<CaptionStyle, "native"> | undefined {
  const style = plan.finish?.captions ?? plan.captions;
  return style === "kinetic" || style === "stickers" ? style : undefined;
}

/** Full motion-design screen (animated typography in the studio's colours, no video). */
export const sceneSchema = z.object({
  kind: z.enum(["title", "list", "quote", "number"]),
  title: z.string().min(1).max(60).describe("title : le titre ; list : l'intitulé ; quote : la citation ; number : le chiffre ou l'offre, ex. « -50 % », « 3 places »"),
  kicker: z.string().max(40).optional().describe("Petit texte au-dessus (title, number) ou auteur de la citation (quote)"),
  items: z.array(z.string().min(1).max(40)).max(5).optional().describe("Lignes de la liste (list), ex. « Lun 18h · Atelier »"),
  background: z.enum(["accent", "ink", "cream"]).describe("accent : couleur du studio ; ink : sombre ; cream : clair"),
});
export type Scene = z.infer<typeof sceneSchema>;

export const editPlanSceneSegmentSchema = z.object({
  scene: sceneSchema,
  duration: z.number().min(1).max(6),
});

/** Name of a text slot in a motion template, e.g. "title" or "price". */
export const SLOT_NAME = /^[a-z][a-z0-9_]{0,23}$/;

/**
 * The moments of her hands a sound can land on (tracking.ts, handMoment): a hand at its highest in the picture (a reach,
 * the top of a jump, her hand on the switch) or its lowest, a hand that has gone up, come down, come toward the camera or
 * moved away, thumb and index that spread, a pinch held.
 */
export const HAND_MOMENTS = ["highest", "lowest", "raised", "lowered", "toward", "away", "spread", "pinch"] as const;
export type HandMomentKind = (typeof HAND_MOMENTS)[number];

/**
 * A light sound effect on something seen (sfx.ts): `at` seconds (from its animation's start on an animation, on the
 * Reel's clock on the plan), `sound` a short generic description in English (« soft pop », « paper whoosh »), the key
 * of the shared library with `seconds`, its length. Written by the motion designer and the editor, never the browser.
 */
export const sfxCueSchema = z.object({
  at: z.number().min(0).max(120),
  sound: z.string().min(2).max(60),
  seconds: z.number().min(0.5).max(3).optional(),
  /** One she asked for (« un petit clic à chaque mot »): kept whatever the level's spacing, under a voice too. */
  asked: z.boolean().optional(),
  /**
   * One of a montage skill's, from its timeline (a key click on each typed letter, a whoosh up to the drop): played on its
   * own moment, never moved onto a cut, all kept one frame apart at least, unless her sound effects are off.
   */
  skill: z.boolean().optional(),
  /** How loud, from the loudness of its level in the mix (dB): a soft tick under it, an impact over it (its peak still capped). */
  gain: z.number().min(-24).max(6).optional(),
  /**
   * A montage skill's burst: the same sound laid again at each of `times` (s after `at`, in order, the first at 0), each at
   * its own gain (dB from the sound's): a clicking that slows down, a roll, denser than a frame (one cue for all of them).
   */
  burst: z
    .object({ times: z.array(z.number().min(0).max(12)).min(1).max(120), gains: z.array(z.number().min(-24).max(6)).max(120).optional() })
    .optional(),
  /**
   * A montage skill's sound on a gesture of hers: when her hand does it in that shot (its index in the plan's segments),
   * read on her hands' tracks (tracking.ts, handMoment), its loudest moment there; else at `at` (its beat). `within`: only
   * then (s, the Reel's clock).
   */
  hand: z
    .object({ shot: z.number().int().min(0).max(80), moment: z.enum(HAND_MOMENTS), within: z.tuple([z.number().min(0), z.number().min(0)]).optional() })
    .optional(),
});
export type SfxCue = z.infer<typeof sfxCueSchema>;

/** How present the sound effects are: light (the default), more, or none. */
export const sfxLevelSchema = z.enum(["light", "more", "off"]);
export type SfxLevel = z.infer<typeof sfxLevelSchema>;

/**
 * What a composition's code draws of her shots, when its montage skill's timeline says it (skills.ts, skillDrawn):
 * `subjects`, the shots it draws her cut out on (by their number in shots), and `objects`, each object it follows on
 * its shot (the filler's name for her file). Only those passages are cut out and followed before the render, where
 * its code, writing a shot as a variable, would have every shot under it read. Kept for `shots` shots: over another
 * number (its code kept over the editor's new shots), it no longer says which, and its code is read again.
 */
export const motionDrawnSchema = z.object({
  shots: z.number().int().min(1).max(200),
  subjects: z.array(z.number().int().min(0).max(199)).max(200).optional(),
  // `still`: read once on its passage's first image (a still camera, whose code reads it there), not followed through it.
  objects: z.array(z.object({ shot: z.number().int().min(0).max(199), name: z.string().min(1).max(120), still: z.boolean().optional() })).max(24).optional(),
});
export type MotionDrawn = z.infer<typeof motionDrawnSchema>;

/** Free motion-design scene: the editor writes the brief, the motion designer (Opus) writes the code. */
export const editPlanMotionSegmentSchema = z.object({
  motion: z.object({
    brief: z.string().min(1).max(4000).describe("Ce que la scène montre et comment elle s'anime, textes exacts compris"),
    /** TSX of `function Scene(props)`, written by the motion designer. */
    code: z.string().max(24000).optional(),
    /** The same, transpiled to plain JS for the renderer. */
    js: z.string().max(40000).optional(),
    /** Fixed scene used if the generated code cannot run. */
    fallback: sceneSchema.optional(),
    /** Scene reused from the motion template library (no motion designer call). */
    template_id: z.uuid().optional(),
    /** Texts for the template's slots (the scene reads them from its `texts` prop). */
    texts: z.record(z.string().regex(SLOT_NAME), z.string().max(200)).optional(),
    /** How far the render moves the scene down (or up, negative; share of the height) so its texts clear the faces under it: set by the engine at render time. */
    shift: z.number().min(-0.75).max(0.75).optional(),
    /** The photos a free scene composes with (a collage), in the order its code reads them (`photos[0]`…): media ids, from the motion designer's answer. */
    photos: z.array(z.string().min(1)).max(4).optional(),
    /**
     * Google Fonts families its code uses besides the Reel's two (a universe she names, the Reel she
     * copies): from the motion designer's answer, loaded with the scene. They follow its code.
     */
    fonts: z.array(z.string().regex(LOOK_FONT)).max(3).optional(),
    /**
     * A collage's composition that draws the whole picture: its ground, the Reel's texts and its end
     * (set by the engine when the motion designer writes it). One written before draws only its shots:
     * the paper and the texts stay the engine's.
     */
    draws_texts: z.boolean().optional(),
    /**
     * A composition written for a Reel with an end card: it draws that card itself (set by the engine when written).
     * One written without it stops before the card, and the engine draws the card (her calendar Reel's end card,
     * added later, was drawn by no one three times).
     */
    draws_end: z.boolean().optional(),
    /** A composition's choice of where the engine sets a voice's subtitles (share of the height): where none of its faces nor texts go. */
    subtitle_y: z.number().min(0.1).max(0.8).optional(),
    /**
     * Where a voice's subtitles laid over a montage skill sit on a pale ground its composition paints (frames from its
     * start, spans), measured by the scene check (paleSpans in skills.ts): written dark there, white elsewhere. Set by the engine.
     */
    subtitle_pale: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(60).optional(),
    /**
     * Its code reads what is said (`spoken`): whether the scene check found it writing those words at their moment
     * (set by the engine; false: it only times its own words on them, and the engine's subtitles stay). It follows its code.
     */
    writes_spoken: z.boolean().optional(),
    /**
     * Its code times its own drawing on what is said (a montage skill timed on her voice, skills.ts): it always gets the
     * words said under it (`spoken`), and the engine's subtitles stay under it unless it writes them (writes_spoken).
     * Set by the engine; it follows its code, never the browser.
     */
    times_spoken: z.boolean().optional(),
    /** Its sound effects, from its own start (the motion designer's answer): they follow its code, never the browser. */
    sounds: z.array(sfxCueSchema).max(16).optional(),
    /**
     * What its code draws of her shots, as its montage skill's timeline says it for that many shots (motionDrawnSchema):
     * the shots it cuts her out on and the objects it follows, read instead of its code. Set by the engine.
     */
    drawn: motionDrawnSchema.optional(),
    /**
     * A ready-to-play effect of the bank (pieces.ts): its key (its model's) and the version its code is, played as it is
     * over the shots under it, its words written by its filler. Set by the engine; a correction fills it again.
     */
    piece: z.object({ key: z.string().min(1).max(40), version: z.number().int().min(1) }).optional(),
    /**
     * A composition's shots as its code was written for them: the clip of each shots[i] (composedShots). Its code names
     * them by index (the lamp of shots[2]), so an object is looked for only on the shot it was written for. Set by the engine.
     */
    laid: z.array(z.string().min(1).max(64)).max(200).optional(),
  }),
  duration: z.number().min(1).max(8),
  /**
   * The footage that keeps playing under the animation (a passage of one of her clips or a photo), from `in` seconds (chosen by the engine when missing);
   * `busy`: the rows of it that must stay seen (faces, lettering; top and height, shares of the frame), set by the engine.
   */
  over: z
    .object({
      clip_id: z.string().min(1),
      in: z.number().min(0).optional(),
      busy: z.array(z.object({ y: z.number().min(0).max(1), h: z.number().min(0).max(1) })).max(8).optional(),
    })
    .optional(),
});

export const editPlanTextSchema = z.object({
  text: z.string().min(1).max(120),
  from: z.number().min(0),
  to: z.number().positive(),
  style: z.enum(["hook", "band", "caption"]),
  /** Words of `text` to stress (accent colour / weight), at most three. */
  emphasis: z.array(z.string().min(1)).max(3).optional(),
  /** Set by hand in the scene editor: where the text sits (top edge, share of the height, inside the safe zone)… */
  y: z.number().min(0.05).max(0.66).optional(),
  /** `y` was set by the engine (off a face or a sign), not by her hand: worked out again for each version. */
  auto_y: z.boolean().optional(),
  /** …its horizontal centre (share of the width; the box narrows to stay in the safe zone)… */
  x: z.number().min(0.3).max(0.7).optional(),
  /** …its size (1 = the style's size)… */
  scale: z.number().min(0.6).max(1.6).optional(),
  /** …and a dark background behind it, to read it on a busy image. */
  backdrop: z.boolean().optional(),
  /** A look of its own (copied from an example, or one of brand.text_looks), instead of the template's style. */
  look: textLookSchema.optional(),
  /**
   * A font of its own for its words, picked by a montage skill's filler for what they evoke (WORD_FONTS of font-pairs.ts,
   * a Google Fonts family): the skill's composition draws it in it (reelTexts[i].font), the render loads it.
   */
  font: z.string().regex(LOOK_FONT).optional(),
  ...listFields,
});

/**
 * Motion templates rendered by Remotion (apps/render); any other template uses the ffmpeg engine.
 * A Reel has no ambiance any more (Tristan: « les ambiances, je comprends pas l'utilité à part
 * cloisonner l'outil »): « libre » is its rhythm (its own tempo, `plan.tempo`) with the look of
 * its charter, « collage » its collage form. doux, dynamique and chic stay for the Reels made
 * before, and name the text styles of a carousel.
 */
export const MOTION_TEMPLATES = ["doux", "dynamique", "chic", "collage", "libre"] as const;
export const motionTemplateSchema = z.enum(MOTION_TEMPLATES);
export type MotionTemplate = z.infer<typeof motionTemplateSchema>;

/**
 * Each template as the manager reads it: what she will see, in plain words, never a
 * designer's adjective (« dynamique » told her nothing). `photo` names it on a carousel,
 * where only the texts change. The keys stay the stored values.
 */
export const AMBIANCES: Record<MotionTemplate, { label: string; hint: string; photo: string }> = {
  doux: { label: "Calme et lumineux", hint: "des plans qui prennent leur temps, une lumière douce, un mot en italique", photo: "Textes légers" },
  dynamique: { label: "Coupes rapides", hint: "des plans courts calés sur la musique, de gros titres, des coups de zoom", photo: "Gros titres" },
  chic: { label: "Sobre et élégant", hint: "peu de texte, de l'italique, un rythme lent", photo: "Italique élégant" },
  collage: { label: "Façon collage", hint: "ses photos et vidéos assemblées comme un collage, superposées et découpées, sous une forme propre à ce Reel", photo: "Papier découpé" },
  libre: { label: "Sur mesure", hint: "le rythme de sa demande et de ses images, le look de sa charte", photo: "Textes légers" },
};

/** What Fauve proposes before a montage, shown on the quote and followed by the editor. */
export const montagePlanSchema = z.object({
  duration: z.number().min(5).max(45).describe("Durée visée en secondes : 7 à 15 pour une annonce ou une ambiance, 20 à 30 pour une histoire (quelqu'un qui parle, un conseil, un avant/après), jusqu'à 45 quand quelqu'un parle ou qu'une voix raconte tout du long"),
  style: motionTemplateSchema.optional().describe("collage si elle veut la forme collage (ses images composées à la main) ; sinon rien : le rythme se décide pour chaque Reel"),
  scenes: z
    .array(
      z.object({
        kind: z.enum(["clip", "animation", "end"]).describe("clip : un passage de ses vidéos ; animation : une scène de motion design ; end : l'écran de fin"),
        what: z.string().min(1).max(140).describe("Ce que montre la scène, en une ligne, textes exacts compris"),
      }),
    )
    .min(1)
    .max(10),
});
export type MontagePlan = z.infer<typeof montagePlanSchema>;

/**
 * Edith's outline as the editor reads it, inside its brief: her proposal, never a plan the manager
 * validated (she never sees it as such). Presented as validated, it bound the editor to 20 s and two
 * animations a florist's 6 s of footage could not carry: what she asked herself is in the brief.
 */
export function planBrief(plan: MontagePlan): string {
  const kinds = { clip: "vidéo", animation: "animation", end: "fin" } as const;
  return [
    `Piste d'Edith (une proposition, pas un plan validé par la gérante : sa demande et ses images passent avant) : ~${Math.round(plan.duration)} s${plan.style === "collage" ? ", en collage" : plan.style && plan.style !== "libre" ? `, ${AMBIANCES[plan.style].label.toLowerCase()}` : ""}.`,
    ...plan.scenes.map((s, i) => `${i + 1}. ${kinds[s.kind]} : ${s.what}`),
  ].join("\n");
}

export const editPlanImageSchema = z.object({
  asset_id: z.string().min(1),
  // Safe zones: never bottom or right edge for text; the logo sits bottom-left or top.
  position: z.enum(["top_left", "top_right", "center", "bottom_left", "bottom_right"]),
  from: z.number().min(0),
  to: z.number().positive(),
});

/**
 * An animation over several shots: a layer above the montage, under its texts (a
 * character who comes back on every shot, a counter that runs, a frame…), from `from`
 * to `to` seconds of the Reel. Written by the motion designer like a scene; its code
 * is given the cuts it spans. It has no fixed fallback: if its code cannot run, it is left out.
 */
export const editPlanLayerSchema = z.object({
  motion: editPlanMotionSegmentSchema.shape.motion.omit({ fallback: true, shift: true }),
  from: z.number().min(0),
  to: z.number().min(0),
  /** A collage's composition: over the whole Reel, it lays the shots on the paper itself (nothing plays under it). Set by the engine. */
  compose: z.boolean().optional(),
  /**
   * Over the whole Reel, it draws the Reel's texts as the Reel she copies draws them (their place, size and how they
   * appear: a title typed word by word, words that slam), the engine laying her shots under it. Set by the engine.
   */
  words: z.boolean().optional(),
  /** A composition that starts after the Reel does (the sound she follows starts its beats later): its first image held until then. Set by the engine. */
  hold_first: z.boolean().optional(),
  /**
   * A composition that draws the Reel's texts (a model's): a soft dark veil on her pictures while its words show, how
   * dark (« voile », « overlay », « on voit pas bien le texte »: Tristan, 6 November). Its lettering, sizes and design stay
   * the model's, never a box in another font (withScrim). Set by the engine, kept by a correction.
   */
  scrim: z.number().min(0.15).max(0.7).optional(),
  /**
   * A model's words right over her shots, as the scene check saw them when it was filled (FAUVE_WORDS of SceneCheck):
   * the render darkens her picture under each one whose letters do not hold on it (veilFor, on the shot's light read
   * before the render), softly and only there; never under words on a ground the model paints itself. Set by the engine.
   */
  ink: z.array(z.lazy(() => inkZoneSchema)).max(48).optional(),
});
export type PlanLayer = z.infer<typeof editPlanLayerSchema>;

/** A model's word over one of her shots: the shot (its index among the composition's), its frames, its box (px), its letters' luminance. */
export const inkZoneSchema = z.object({
  shot: z.number().int().min(0).max(199),
  from: z.number().int().min(0),
  to: z.number().int().min(0),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  ink: z.number().min(0).max(1),
});
export type InkZone = z.infer<typeof inkZoneSchema>;

/** The scene check's words of each scene (smoke.mjs `words`), read leniently: a zone it cannot read is left out. */
export function readInkZones(words: Record<string, unknown>): Record<string, InkZone[]> {
  return Object.fromEntries(
    Object.entries(words).map(([id, list]) => [id, (Array.isArray(list) ? list : []).flatMap((z) => (inkZoneSchema.safeParse(z).success ? [inkZoneSchema.parse(z)] : [])).slice(0, 48)]),
  );
}

/** The most words an effect's kit lists for her to change. */
export const EFFECT_WORDS_MAX = 12;

/**
 * A text the effects agent drew in its video (words.json of its kit): she changes it herself and its
 * render script draws the effect again with it. `label` says which text it is in her words, `max` how
 * long it may get and still fit its place.
 */
export const effectWordSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  label: z.string().min(1).max(80),
  text: z.string().min(1).max(200),
  max: z.number().int().min(1).max(200),
});
export type EffectWord = z.infer<typeof effectWordSchema>;

/** Where a cut-out of one of her photos is laid over a shot of a copied Reel (copy.ts): standing on the bottom edge (a person), big in the middle (an object), or one of a pair. */
export const COPY_PLACES = ["stand", "center", "left", "right"] as const;
const COPY_LINE = z.string().min(1).max(48);
const COPY_HEX = z.string().regex(/^#[0-9a-f]{6}$/i);

/**
 * A simple copied Reel remade by code (copy.ts, no editor nor motion designer): her shots on the model's own cut
 * times, the subjects of her photos cut out and laid over them, its held title drawn as the model draws it, and its
 * ending card. Drawn by `CopyLayer` (apps/render/src/Copy.tsx), above the shots and under the logo. Set by the engine.
 */
export const copyLayerSchema = z.object({
  /** `segment`: the shot it is laid on; `at`: seconds into that shot when it lands. */
  cutouts: z
    .array(z.object({ segment: z.number().int().min(0).max(200), photo: z.string().min(1).max(80), place: z.enum(COPY_PLACES), at: z.number().min(0).max(10) }))
    .max(120),
  /** Its title, held from `from` to `to` (s): its lines, drawn in the model's way (its font, its stroke, its lines staggered or not, its tilt, its shadow). */
  title: z
    .object({
      lines: z.array(COPY_LINE).min(1).max(4),
      from: z.number().min(0),
      to: z.number().min(0),
      font: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/).optional(),
      stroke: z.enum(["thin", "regular", "thick"]),
      staggered: z.boolean(),
      tilt: z.number().min(-45).max(45),
      shadow: z.enum(["none", "soft", "strong"]),
      color: COPY_HEX,
      upper: z.boolean(),
      /** Its top, as a share of the height. */
      y: z.number().min(0.04).max(0.7),
    })
    .nullable(),
  /** Its ending: a plain ground over the last shot from `from` (s), its cards of a few small lines one after the other. */
  end: z
    .object({
      from: z.number().min(0),
      ground: COPY_HEX,
      ink: COPY_HEX,
      cards: z.array(z.object({ at: z.number().min(0), lines: z.array(COPY_LINE).min(1).max(4) })).min(1).max(3),
    })
    .nullable(),
});
export type CopyLayer = z.infer<typeof copyLayerSchema>;

/**
 * Something she adds on her Reel, drawn by the engine over whatever is there, a composition too, free (Tristan: « si je
 * veux ajouter qq chose à un reel je comprends pas pq je peux pas »): a text, or one of her photos (its subject cut out
 * when it has a clean one), from `from` to `to` s. x, y: its centre, shares of the frame; w: a photo's width, or a
 * text's type size, share of the width.
 */
export const planOverlaySchema = z.object({
  kind: z.enum(["text", "photo"]),
  text: z.string().trim().min(1).max(90).optional(),
  media_id: z.string().min(1).max(80).optional(),
  cutout: z.boolean().optional(),
  from: z.number().min(0),
  to: z.number().min(0),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.03).max(1),
});
export type PlanOverlay = z.infer<typeof planOverlaySchema>;
/** The most elements she adds on one Reel. */
export const MAX_OVERLAYS = 8;

export const editPlanObjectSchema = z.object({
  format: z.enum(["9:16", "1:1", "4:5"]),
  duration: z.number().min(3).max(90),
  template: z.string().min(1),
  /** The Reel's rhythm, in beats per minute, chosen by the editor for this Reel: its cuts, its music and how its words move. Without it, the template's. */
  tempo: z.number().min(60).max(140).optional(),
  /**
   * When its first beat falls (s, under one beat), for a Reel that follows a sound she gave by a link (sound-follow.ts):
   * its cuts land on beat_at + k beats, on that sound's beats, its first shot held that much longer. Set by the engine.
   */
  beat_at: z.number().min(0).max(3).optional(),
  segments: z.array(z.union([editPlanSegmentSchema, editPlanSceneSegmentSchema, editPlanMotionSegmentSchema])).min(1),
  texts: z.array(editPlanTextSchema),
  images: z.array(editPlanImageSchema),
  transitions: z.enum(["cut", "fade", "light_zoom"]),
  subtitles: z.boolean(),
  /** How what is said is written (CAPTION_STYLES), chosen by the editor; her finish (finish.captions) comes first. */
  captions: z.enum(CAPTION_STYLES).optional(),
  music: z.null(),
  /** Google Fonts families: display for hooks and titles, body for the rest (default: template or brand fonts). */
  fonts: z
    .object({ display: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/).optional(), body: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/).optional() })
    .optional(),
  /** This Reel's own colours over her charter's, the main one first: chosen by the editor (the copied Reel's are offered to it). */
  colors: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).min(1).max(3).optional(),
  /** Closing card over the Reel's last seconds: studio name or logo, plus a call to action. */
  /**
   * logo_named: set by the engine, whether her logo already writes her name (the end card then does not
   * write it again under it). Absent on plans made before it: the logo is taken to write it.
   * seconds: its length, set by the engine (END_CARD_SECONDS of motion.ts); absent on plans made before it: 1,6 s.
   */
  end_card: z
    .object({ title: z.string().min(1).max(40), subtitle: z.string().max(60).optional(), logo_named: z.boolean().optional(), seconds: z.number().min(1).max(4).optional() })
    .optional(),
  /** Her own voice over the Reel: a voice note (media_assets, with its transcript), from `at` seconds. Set from the post, never written by the editor. */
  // `at`: where the recording starts on the Reel's clock; negative, the silence before its first word is cut.
  voice: z.object({ media_id: z.string().min(1), at: z.number().min(-30).max(10) }).optional(),
  /**
   * A model whose words are what its voice says (MontageSkill.saysWords, « Celui-là, celui-là… »; model-voice.ts): the
   * voice that says them (one of Edith's voices or her own clone, read again by voiceIn) and what its track says (`key`:
   * its words, their moments and that voice). Its track is `voice` (from 0, subtitles off: its words are on screen); a
   * key that no longer matches (her words changed by hand), or no track yet (another voice asked), is made again at the
   * render. Set by the engine, never the browser.
   */
  says_words: z.object({ voice_id: z.string().regex(/^[A-Za-z0-9]{10,40}$/), key: z.string().max(40).optional() }).optional(),
  /**
   * Her own recorded voice leads a model whose words are what its voice says (MontageSkill.heard, « Celui-là, celui-là… »;
   * own-voice.ts): her recording (`media_id`: her voice note, or the voice taken from one of her videos), played whole as
   * the plan's voice (`voice`: her recording itself, or its track with her « euh » and long pauses cut), subtitles off,
   * the model's cuts and its words on her words; `key`, what that voice plays (her recording, its cuts, where it starts).
   * Set by the engine, never the browser.
   */
  voice_leads: z.object({ media_id: z.string().min(1).max(80), key: z.string().regex(/^[0-9a-f]{8,40}$/) }).optional(),
  /**
   * A look over the whole video, under the texts (looks.ts: its grade and its texture, as settings written from her
   * words, the Reel she copies, or a preset), on her request, the Reel she copies, or her default for all her Reels.
   */
  look: reelLookSchema.optional(),
  /** The preset a plan made before named for its look (film dust, a disposable camera, a VHS tape…): planLook reads it. */
  effect: z.enum(REEL_EFFECTS).optional(),
  /** Where a voice's subtitles sit for the whole Reel (top, share of the height), set by the engine off the faces: they never move from shot to shot. */
  subtitle_y: z.number().min(0.1).max(0.8).optional(),
  /** Her finishing touches for this Reel (reelFinishSchema): carried from one version to the next, never written by the editor. */
  finish: reelFinishSchema.optional(),
  /** Animations over several shots (see editPlanLayerSchema). */
  layers: z.array(editPlanLayerSchema).max(3).optional(),
  /** A Reel made by the effects agent (effects.ts) or by the director of every new Reel (reel-director.ts): its one shot is the finished video, played as it is. Set by the engine. */
  baked: z
    .object({
      by: z.enum(["agent", "director"]),
      session: z.string().min(1).max(80),
      /** Its kit in Storage (its render script and what it reads): the video redone with other words, without the agent. */
      kit: z.string().min(1).max(300).optional(),
      /** The words drawn in its image, as she can change them. */
      words: z.array(effectWordSchema).max(EFFECT_WORDS_MAX).optional(),
      /** Her files as the kit names them (video1.mov…, voix.ogg), given back under the same names. */
      files: z
        .array(z.object({ name: z.string().regex(/^[A-Za-z0-9._-]{1,60}$/), media_id: z.string().min(1).max(80) }))
        .max(25)
        .optional(),
    })
    .optional(),
  /** A simple copied Reel remade by code (copyLayerSchema): its cut-outs, its title and its ending, drawn over the shots. */
  copy: copyLayerSchema.optional(),
  /** A Reel made on a montage skill (skills.ts): its model's key and the skill's version. Set by the engine; a correction is filled again on it. */
  skill: z
    .object({
      key: z.string().min(1).max(40),
      version: z.number().int().min(1),
      /** The settings her words chose (skills.ts, SkillSetting): kept by a correction unless it asks another. */
      settings: z.record(z.string().max(40), z.string().max(40)).optional(),
      /** Its timeline was her own voice's (MontageSkill.heard): its cuts and its words on her words, never on its beats. */
      heard: z.boolean().optional(),
    })
    .optional(),
  /** What she added on it (planOverlaySchema), over everything. */
  overlays: z.array(planOverlaySchema).max(MAX_OVERLAYS).optional(),
  /** Her videos kept whole and horizontal, on black above and below (her request, read by her contract): the engine draws it. */
  frame: z.enum(["letterbox"]).optional(),
  /**
   * Sound effects on the Reel's clock: those she asked for on each text or cut (her contract), placed by the engine, or a
   * montage skill's, from its timeline (skill).
   */
  sounds: z.array(sfxCueSchema).max(40).optional(),
  /**
   * How its music is shaped (music-shape.ts: its pauses, its muffled passages, its end), from a montage skill's timeline:
   * applied by the mix to whatever music it gets. Set by the engine, never by the editor nor the browser.
   */
  music_shape: musicShapeSchema.optional(),
});

export const editPlanSchema = editPlanObjectSchema.superRefine((plan, ctx) => {
  plan.segments.forEach((s, i) => {
    if ("clip_id" in s && s.out <= s.in) {
      ctx.addIssue({ code: "custom", path: ["segments", i, "out"], message: "out must be after in" });
    }
  });
  for (const [key, items] of [["texts", plan.texts], ["images", plan.images]] as const) {
    items.forEach((t, i) => {
      if (t.to <= t.from || t.to > plan.duration) {
        ctx.addIssue({ code: "custom", path: [key, i, "to"], message: "must end after start and within duration" });
      }
    });
  }
});
export type EditPlan = z.infer<typeof editPlanSchema>;
export type ClipSegment = z.infer<typeof editPlanSegmentSchema>;
export type PlanSegment = EditPlan["segments"][number];

export const isClipSegment = (s: PlanSegment): s is ClipSegment => "clip_id" in s;
export type MotionSegment = z.infer<typeof editPlanMotionSegmentSchema>;
export const isMotionSegment = (s: PlanSegment): s is MotionSegment => "motion" in s;
/** The ease of a speed ramp: this much of the clip on each side of the slow passage plays halfway between (seconds of the clip). */
export const RAMP_EASE = 0.12;

/**
 * A shot's passages at each speed, in times of the clip: one at its speed; with a ramp, as filmed,
 * halfway, slow around the gesture, halfway, as filmed (empty passages left out).
 */
export function speedPieces(s: Pick<ClipSegment, "in" | "out" | "speed" | "ramp">): { from: number; to: number; speed: number }[] {
  const speed = s.speed ?? 1;
  if (!s.ramp || speed >= 1) return [{ from: s.in, to: s.out, speed }];
  const mid = (1 + speed) / 2;
  const a = s.ramp.at - s.ramp.hold / 2;
  const b = s.ramp.at + s.ramp.hold / 2;
  const edges = [s.in, a - RAMP_EASE, a, b, b + RAMP_EASE, s.out].map((t) => Math.min(s.out, Math.max(s.in, t)));
  return [1, mid, speed, mid, 1].flatMap((v, k) => (edges[k + 1]! - edges[k]! > 1e-6 ? [{ from: edges[k]!, to: edges[k + 1]!, speed: v }] : []));
}

/** How long a segment lasts in the video (a shot at another speed lasts its clip time divided by the speed; a ramp, each passage at its own). */
export const segmentSeconds = (s: PlanSegment) => (isClipSegment(s) ? speedPieces(s).reduce((sum, p) => sum + (p.to - p.from) / p.speed, 0) : s.duration);

/** A shot laid beside the others on the same moment (ClipSegment.beside): its time is counted once, only a composition draws it. */
export const isBeside = (s: PlanSegment): boolean => isClipSegment(s) && Boolean(s.beside);

/**
 * When each segment starts in the video and how long it plays (seconds, without the fades' overlap), and where the
 * video ends: the main line one shot after the other, a shot laid beside the others (beside) at its own moment, adding
 * nothing to the length. The plain sum of the segments for a plan without any (every plan made before).
 */
export function segmentSpans(segments: PlanSegment[]): { spans: { start: number; length: number }[]; end: number } {
  let cursor = 0;
  let end = 0;
  const spans = segments.map((s) => {
    const length = Math.max(0, segmentSeconds(s));
    const start = isClipSegment(s) && s.beside ? s.beside.at : cursor;
    if (!(isClipSegment(s) && s.beside)) cursor += length;
    end = Math.max(end, start + length, cursor);
    return { start, length };
  });
  return { spans, end };
}

/** When a moment of the clip (`clip`, seconds) shows in a shot, in seconds from the shot's start (its speed and its ramp counted). */
export function screenTime(s: Pick<ClipSegment, "in" | "out" | "speed" | "ramp">, clip: number): number {
  let seconds = 0;
  for (const p of speedPieces(s)) {
    if (clip <= p.from) break;
    seconds += (Math.min(clip, p.to) - p.from) / p.speed;
  }
  return seconds;
}

/** Every clip or photo a plan plays: its shots and the footage under its animations. */
export function planMediaIds(plan: Pick<EditPlan, "segments"> & { layers?: EditPlan["layers"] }): string[] {
  return [
    ...new Set(
      [
        ...plan.segments.flatMap((s) => (isClipSegment(s) ? [s.clip_id] : isMotionSegment(s) ? [...(s.over ? [s.over.clip_id] : []), ...(s.motion.photos ?? [])] : [])),
        ...(plan.layers ?? []).flatMap((l) => l.motion.photos ?? []),
      ],
    ),
  ];
}

/** The photos the plan's animations compose with (scenes and animations over several shots). */
export function scenePhotoIds(plan: Pick<EditPlan, "segments"> & { layers?: EditPlan["layers"] }): string[] {
  return [...new Set([...plan.segments.flatMap((s) => (isMotionSegment(s) ? (s.motion.photos ?? []) : [])), ...(plan.layers ?? []).flatMap((l) => l.motion.photos ?? [])])];
}

/** The plan with its motion-design scenes removed (what the ffmpeg engine can render): its main line of shots, one after the other (a shot laid beside them is a composition's to draw). */
export function withoutScenes(plan: EditPlan): EditPlan {
  return { ...plan, segments: plan.segments.filter((s) => isClipSegment(s) && !s.beside) };
}

// ---------------------------------------------------------------------------
// Clip analysis returned by the video model (Gemini).
// ---------------------------------------------------------------------------

const seconds = z.number().min(0).describe("Secondes depuis le début du clip, ex. 3.5");

/** What an editor reads in a shot besides its content: its size, the camera, where the subject is, how beautiful it is. */
export const shotLookSchema = z.object({
  framing: z
    .enum(["wide", "medium", "close", "detail"])
    .describe("Valeur de plan : wide (plan large, le lieu entier), medium (plan moyen, une personne à mi-corps ou en entier), close (gros plan : un visage, des mains au travail), detail (très gros plan : un objet, une texture, un geste précis)"),
  camera: z.enum(["static", "handheld", "moving"]).describe("static : caméra immobile (posée ou sur pied) ; handheld : tenue à la main, petits mouvements ; moving : panoramique, travelling ou suivi du sujet"),
  subject_box: z.array(z.number()).describe("Boîte du sujet principal au milieu du plan : [ymin, xmin, ymax, xmax] sur une grille de 0 à 1000"),
  beauty: z.number().int().min(1).max(5).describe("Beauté du plan (lumière, cadrage, netteté, couleurs) : 1 médiocre, 3 correct, 5 superbe"),
});
export type ShotLook = z.infer<typeof shotLookSchema>;

/** The light retouch a clip needs to look its best and match the others (0 = leave as is). */
export const clipCorrectionSchema = z.object({
  exposure: z.number().min(-1).max(1),
  contrast: z.number().min(-1).max(1),
  saturation: z.number().min(-1).max(1),
  warmth: z.number().min(-1).max(1),
  straighten: z.number().min(-10).max(10).describe("Degrés pour remettre l'horizon ou les verticales droites, 0 si c'est droit"),
});

/** What the people in a clip do, moment by moment: an editor cuts on a gesture, an animation can start from one or follow it. */
const clipActionsSchema = z
  .array(z.object({ start: seconds, end: seconds, what: z.string() }))
  .max(16)
  .describe(
    "Chaque geste ou mouvement net d'une personne, daté (début et fin), en une phrase courte et factuelle qui dit la main ou la partie du corps et où (« elle montre la vitrine de la main droite », « il lance la pâte en l'air », « elle se retourne vers la caméra ») ; vide s'il n'y a personne",
  );

const clipShotBase = z.object({
  start: seconds,
  end: seconds,
  description: z.string().describe("Ce qui se passe dans ce plan"),
  subject: z.string().describe("Sujet principal : groupe, équipe, client, mains, produit, plat, outil, détail…"),
  energy: z.number().int().min(1).max(5).describe("1 = calme, 5 = très dynamique"),
  hook_score: z.number().int().min(1).max(5).describe("Potentiel comme accroche des 2 premières secondes"),
  quality: z.object({
    blurry: z.boolean(),
    dark: z.boolean(),
    shaky: z.boolean(),
    // « Visite d'Indar », 18 November: the mirror selfie in the toilets, the phone in the frame, was cut into the Reel.
    slip: z
      .boolean()
      .optional()
      .describe("Plan raté de tournage : le reflet de la personne qui filme ou son téléphone dans un miroir, une main ou un doigt devant l'objectif, le sol ou le plafond en filmant sans le vouloir"),
  }),
  faces_visible: z.boolean(),
});

const timedSpan = z.object({ start: z.number().min(0), end: z.number().min(0) });

/**
 * Her speech in a video, read precisely once after the analysis (speech.ts): its sound cleaned
 * (a neural denoiser, only when it was noisy), its hesitations (« euh », « hum ») and its pauses
 * measured, so the engine cuts them out where someone speaks to the camera. `source`: where the
 * words' times come from, Scribe (exact) or Gemini's reading (approximate: only the pauses are cut then).
 */
export const clipSpeechSchema = z.object({
  source: z.enum(["scribe", "gemini"]),
  cleaned: z.boolean(),
  /** The noise floor it had (dBFS), measured before cleaning. */
  floor: z.number().nullable(),
  fillers: z.array(z.object({ w: z.string(), start: z.number().min(0), end: z.number().min(0) })).max(200),
  pauses: z.array(timedSpan).max(300),
  /** The copy with its sound cleaned, in Storage beside the video (the video keeps its sound as recorded). */
  path: z.string().max(300).optional(),
  /** That copy keeps only the voice (the music and noise behind removed by ElevenLabs' voice isolator), not just denoised. */
  isolated: z.boolean().optional(),
  /**
   * Her other videos measured against this one for one take filmed by two phones (takes.ts): each one's offset (s: its
   * time = this one's + offset), how sure (its onsets' correlation) and whether it is the same take. Measured once.
   */
  takes: z
    .array(z.object({ media_id: z.string().min(1).max(80), offset: z.number().min(-600).max(600), score: z.number().min(-1).max(1), same: z.boolean() }))
    .max(8)
    .optional(),
});
export type ClipSpeech = z.infer<typeof clipSpeechSchema>;

export const clipAnalysisSchema = z.object({
  duration: z.number().positive().describe("Durée totale du clip en secondes"),
  orientation: z.enum(["portrait", "landscape", "square"]),
  summary: z.string().describe("Ce qu'on voit, en une ou deux phrases"),
  setting: z.string().describe("Lieu et matériel : salle, machine, fauteuil, cuisine, comptoir, vitrine, extérieur…"),
  lighting: z.enum(["good", "ok", "poor"]),
  // The look fields came later: older analyses do not have them.
  shots: z.array(clipShotBase.extend(shotLookSchema.partial().shape)).describe("Plans successifs, sans trou ni chevauchement"),
  best_moments: z
    .array(z.object({ start: seconds, end: seconds, why: z.string() }))
    .max(3)
    .describe("Les meilleurs passages pour un Reel, du meilleur au moins bon"),
  transcript: z.string().describe("Paroles audibles, vide s'il n'y en a pas"),
  // Came later: older analyses do not have it.
  music_under_speech: z.boolean().optional().describe("Vrai si une musique (enceinte, radio, playlist du lieu) s'entend derrière quelqu'un qui parle"),
  words: z
    .array(z.object({ w: z.string(), start: seconds, end: seconds }))
    .max(400)
    .optional()
    .describe("Chaque mot prononcé avec son début et sa fin, pour les sous-titres mot à mot ; vide s'il n'y a pas de voix"),
  issues: z.array(z.string()).describe("Problèmes techniques à signaler : flou, contre-jour, bougé, son inaudible…"),
  // Came later: older analyses do not have them.
  actions: clipActionsSchema.optional(),
  correction: clipCorrectionSchema.optional().describe("La retouche légère qui rendrait le clip plus beau et naturel sur Instagram, comme un bon étalonneur : ±0,1 à ±0,3 en général, 0 pour ne rien changer"),
  /** Set by the engine after the analysis (never asked of Gemini): her speech read precisely. */
  speech: clipSpeechSchema.optional(),
});
export type ClipAnalysis = z.infer<typeof clipAnalysisSchema>;

/** What Gemini is asked for: the same, with the look of every shot and the clip's correction required. */
export const clipAnalysisRequestSchema = clipAnalysisSchema.omit({ speech: true }).extend({
  shots: z.array(clipShotBase.extend(shotLookSchema.shape)).describe("Plans successifs, sans trou ni chevauchement"),
  actions: clipActionsSchema,
  correction: clipCorrectionSchema.describe("La retouche légère qui rendrait le clip plus beau et naturel sur Instagram, comme un bon étalonneur : ±0,1 à ±0,3 en général, 0 pour ne rien changer"),
});

// ---------------------------------------------------------------------------
// Brand profile (versioned in brand_profiles.profile).
// ---------------------------------------------------------------------------

export const MOODBOARD_MAX_ITEMS = 12;
export const moodboardSchema = z.object({
  items: z
    .array(z.object({ path: z.string().max(300), note: z.string().max(200).optional() }))
    .max(MOODBOARD_MAX_ITEMS),
  /** Fauve's reading of the images: the art direction they imply, in words. */
  reading: z.string().max(2000).optional(),
  palette: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).max(6).optional(),
  read_at: z.string().optional(),
});
export type Moodboard = z.infer<typeof moodboardSchema>;

export const brandProfileSchema = z.object({
  tone: z.string().describe("Ton des légendes, ex. « doux, phrases courtes, un peu d'humour »"),
  caption_length: z.enum(["short", "medium", "long"]),
  emojis: z.enum(["none", "few", "many"]),
  hashtags: z.array(z.string()).describe("Hashtags récurrents, sans #"),
  visual_notes: z.string().describe("Couleurs, cadrages, ambiance"),
  colors: z
    .array(z.string().regex(/^#[0-9a-f]{6}$/i))
    .max(6)
    .optional()
    .describe("Couleurs de la charte, la principale en premier (ex. tirées du site web)"),
  fonts: z.array(z.string().max(60)).max(3).optional().describe("Polices de la charte (Google Fonts) : titres d'abord, puis texte"),
  /** Her site's fonts that Google does not serve, and the free twin Edith chose for each by looking at it (the render loads the twin). */
  font_twins: z.record(z.string().max(60), z.string().regex(/^[A-Za-z0-9 ]{2,40}$/)).optional(),
  logo_url: z.url().optional(),
  /** The studio's own fonts (files uploaded in Style, private bucket): usable by name like any Google font. */
  custom_fonts: z
    .array(z.object({ family: z.string().regex(/^[A-Za-z0-9 ]{2,40}$/), path: z.string().max(300) }))
    .max(6)
    .optional(),
  /** Logo uploaded in the web app (path in the private media bucket); wins over logo_url. */
  logo_path: z.string().max(300).optional(),
  /** Free-text art direction written by the manager, followed by the editor and the motion designer. */
  art_direction: z
    .string()
    .max(1500)
    .optional()
    .describe("Direction artistique libre : ambiance, couleurs, typographie, rythme, ce qu'on aime et ce qu'on évite"),
  /** Where her colours and fonts come from: her site, her logo and images, or her hand (imagesOwnCharter). */
  charter_from: z.enum(["site", "images", "hand"]).optional(),
  /** The site her look was last read from, and what that reading wrote (a new site's reading replaces only those). */
  site_read: z.object({ url: z.string().max(500), at: z.string(), direction: z.string().max(600).optional(), tone: z.string().max(300).optional() }).optional(),
  /** She wrote her art direction herself (Style): no reading replaces it. */
  art_direction_from: z.literal("hand").optional(),
  /** The art direction as settings (read from her site or her moodboard): what every Reel and photo applies. */
  signature: brandSignatureSchema.optional(),
  /** A hook and a line in her own words, to show her style on one of her photos (Style step). */
  style_sample: styleSampleSchema.optional(),
  /** Inspiration images from the Style page, and Fauve's reading of them (what the montage follows). */
  moodboard: moodboardSchema.optional(),
  /** Text looks the manager keeps (copied from examples she sent, or set by hand). */
  text_looks: z.array(savedLookSchema).max(12).optional(),
  /** Edith's voice over the Reels: when, and which voice (absent: auto, the first voice). */
  voice: voiceSettingSchema.optional(),
  /** Her sound effects on all her next Reels (light, more, off): absent, light (sfx.ts). */
  sfx: sfxLevelSchema.optional(),
  /** Her finishing touches for all her Reels (each Reel can change them): set by Edith's set_finish without a Reel. */
  finish: reelFinishSchema.optional(),
  /** A look on all her Reels, when she asked for one (Edith's set_look without a Reel): each Reel can change it. */
  look: reelLookSchema.optional(),
  dos: z.array(z.string()),
  donts: z.array(z.string()),
});
export type BrandProfile = z.infer<typeof brandProfileSchema>;
