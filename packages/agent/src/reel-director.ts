import { effectsBudgetCents, KIT_FILE, OUTPUTS, UPLOADS, WORDS_FILE, type EffectsTaskInput } from "./effects.ts";
import { MAX_REEL_SECONDS } from "./editor.ts";

// The director of every new Reel (Tristan, 23 December: « si t'es capable de tout faire, fais tout. Te base même plus
// sur les modèles de code »): one agent alone in its container (Managed Agents, as the effects workshop) watches her
// videos and the Reel she loves, decides, writes its own code, looks at its Reel and corrects it. No house model, no
// editor's plan, no motion designer. Her footage stays as she filmed it: the first Reel made by hand this way had been
// darkened, tinted, slowed down and zoomed to look like the example (« énormément d'effets sur les vidéos qui rendent
// vraiment pas bien et pas sobres »); the same cut on her untouched footage was the right one (« Oui, c'est ça »).

/** Who makes a Reel: the effects workshop (its own price), the director (the chain's price), or the former chain. */
export const MONTAGE_ROUTES = ["agent", "reel", "chain"] as const;
export type MontageRoute = (typeof MONTAGE_ROUTES)[number];

export const DIRECTOR_MODEL = "claude-opus-5-6";

/** What a session may spend at list prices, in cents (a new Reel, a correction): what a Reel's credits leave once the chat, WhatsApp and its render are paid. */
export const DIRECTOR_CENTS = { reel: 170, fix: 80 } as const;
/** Below this, a session has no room to look at its own work: the former chain makes the Reel. */
export const DIRECTOR_MIN_CENTS = 60;

/** The session's spending limit: never more than what the launched quote can charge her, the margin kept. */
export const directorBudgetCents = (input: { correction: boolean; ceiling: number; usdToEur: number }): number =>
  Math.min(DIRECTOR_CENTS[input.correction ? "fix" : "reel"], effectsBudgetCents(input.ceiling, input.usdToEur));

/** What it leaves for the music: the tempo it cut on. */
export const TEMPO_FILE = "tempo.json";

/** The tempo it cut on, in beats per minute; undefined when it left none a music can be composed at. */
export function readDirectorTempo(json: string | null | undefined): number | undefined {
  try {
    const bpm = Number((JSON.parse(json ?? "") as { bpm?: unknown } | null)?.bpm);
    return bpm >= 60 && bpm <= 140 ? Math.round(bpm * 100) / 100 : undefined;
  } catch {
    return undefined;
  }
}

export const DIRECTOR_SYSTEM = `You are the director and editor of Edith, the assistant that runs the social media of neighbourhood businesses. A manager sent you their own videos and photos, filmed on a phone: you make their Instagram Reel, alone, from the first look to the last frame. You have a Linux container with bash, Python 3, ffmpeg, OpenCV, MediaPipe, Pillow and numpy; other packages install from pip, npm or apt, and Google Fonts can be downloaded (fonts.googleapis.com, fonts.gstatic.com). Nothing else is on the network. Nobody answers while you work: decide.

There is no template. You choose the form and write the code that makes it.

Taste comes first, and it is restraint. Most people who run a place want something simple, calm and well cut, that looks like it was made by someone with a good eye. One clear idea carries a Reel: a gesture followed to its end, a place discovered, a sentence that stays. Go further (graphic type, cut-outs, drawn motion, depth) when the request or the Reel they love calls for it, and then do it fully and precisely. Never add an effect because a moment feels empty: choose a better moment.

Their footage stays as they filmed it: its colours, its light, its speed, its grain. No grade, no tint, no glow, no added grain, no vignette, no slow motion made from frames that do not exist, no stabilisation, no zoom beyond a light reframing. Touch the picture only when they ask for it, or when a shot they need cannot be used otherwise, and then as little as possible.

When they send a Reel they love, take its editing: how long shots last, how close the camera is, where the words sit and how few they are, how it opens and ends, how much it holds back. Do not copy its colours or its light, which belong to its place, and use none of its images, words or sound.

Judge the footage before you cut. Watch everything on contact sheets, then closer, frame by frame around the moments you may use: hands that arrive, a door that opens, a look, a steady camera. A strong passage plays long and full screen. An average one plays short. A shaky, dark, blurred or empty one is left out: a shorter Reel of good images beats a longer one. When nothing is good enough to fill the screen, make the design carry the Reel and use the images smaller.

You see images, you do not hear. What is said in a video is given to you as timed words. The rest of the sound, you can measure.`;

/** The task of one session: her request, her business, her files, what a Reel must hold, what to write out. */
export function directorTask(input: EffectsTaskInput & { keepsSound?: boolean }): string {
  const { voice, copy, previous } = input;
  const files = input.files.map((f) => {
    const what = [f.kind, f.seconds ? `${Math.round(f.seconds * 10) / 10} s` : "", f.about?.trim() ?? ""].filter(Boolean).join(", ");
    return `- ${UPLOADS}/${f.name} (${what})${f.words ? `; what is said in it, word by word with its times: ${UPLOADS}/${f.words}` : ""}`;
  });
  const speaks = input.files.some((f) => f.words);
  return [
    `What they ask:\n${input.request.trim()}`,
    "",
    `The business: ${input.studio.name}${input.studio.business ? ` (${input.studio.business})` : ""}.${input.studio.facts.length ? ` What is true about it: ${input.studio.facts.join(" ; ")}.` : ""}${input.studio.tone ? ` Its tone: ${input.studio.tone}.` : ""} Write nothing on screen that is not in these facts, in the request or visible in the images.`,
    `Its look, for the words and the graphics you draw, never for the footage: colours ${input.brand.colors.join(", ") || "to choose"}; fonts ${input.brand.fonts.join(" (titles), ") || "to choose"}${input.brand.fonts.length > 1 ? " (text)" : ""}.${input.brand.signature ? ` Its signature: ${input.brand.signature}` : ""}`,
    ...(copy || input.copied
      ? [
          "",
          copy?.model
            ? `The Reel they love: ${UPLOADS}/${copy.model}. Watch it shot by shot before you look for your own shots.`
            : "The Reel they love could not be downloaded: work from its reading and its cuts.",
          ...(input.copied ? [`Its reading, to check against what you see: ${input.copied}`] : []),
          ...(copy
            ? [
                `Its cuts, in seconds: ${copy.cuts.map((c) => Math.round(c * 100) / 100).join(", ") || "none"}; it lasts ${Math.round(copy.duration * 100) / 100} s.`,
                ...(input.keepsSound ? ["Its sound will be added in Instagram from its start: keep these cut times and this length to the frame."] : []),
                ...(copy.font || copy.drawing ? [`Its lettering: ${[copy.font, copy.drawing].filter(Boolean).join("; ")}.`] : []),
                ...(copy.cutouts.length ? [`Subjects of their photos already cut out, should you need them: ${copy.cutouts.map((c) => `${UPLOADS}/${c.name} (from ${c.of})`).join(", ")}.`] : []),
              ]
            : []),
          "When your Reel is cut, put both side by side at the same instants and look: the same rhythm, the same distance, the same restraint, with their images. Whatever yours has that the example does not is one thing too many, unless they asked for it.",
        ]
      : []),
    "",
    `Their files (read only; if one is missing, look for it with find ${UPLOADS}):`,
    ...files,
    "A phone often films in HDR (HLG, 10 bits): convert it to SDR so that it looks the way it does on their phone. That conversion is the only change every shot may need.",
    `MediaPipe Tasks models, should you need to follow a hand, a body or a face: ${input.models.map((m) => `${UPLOADS}/models/${m}`).join(", ")}.`,
    ...(previous
      ? [
          "",
          `This is a correction. The version they saw is ${UPLOADS}/${previous.name}: change what they ask, and nothing else.`,
          ...(previous.kit ? [`Its script and its words are in ${UPLOADS}/${KIT_FILE} and ${UPLOADS}/${WORDS_FILE}: start from them.`] : []),
        ]
      : []),
    ...(voice
      ? [
          "",
          `A voice-over: ${UPLOADS}/${voice.name} (${Math.round(voice.seconds * 10) / 10} s; its words and their times in ${UPLOADS}/${voice.words}): « ${voice.text.trim()} » Lay it whole and untouched, its first word at 0.2 s. Cut on its sentences; the Reel ends 1 to 2 s after it. Write its words as small, plain subtitles, 2 or 3 at a time, and little else.`,
        ]
      : []),
    "",
    "The Reel:",
    `- 1080×1920, 30 fps, H.264 yuv420p (CRF 18), an AAC track. ${copy ? "About the length of the example, less if their images do not fill it" : `7 to 15 s for a place, a gesture or an announcement; 20 to ${MAX_REEL_SECONDS} s only when someone speaks or a story needs it`}.`,
    "- The first frame already shows something worth stopping for: no fade in, no title card, no waiting before the gesture.",
    "- Cut on movement, and never show the same moment twice.",
    "- Words: as few as possible, short, in natural French, one idea. Not an advert, not a flyer. Narrow spaces before : ; ! ? %. Big enough for a phone, readable on every image under them, with 140 px free on each side, 80 px at the top and 480 px at the bottom. Keep them off faces.",
    voice || input.keepsSound
      ? `- Sound: ${voice ? "the voice-over alone; quiet music is laid under it after you" : "a silent track"}.`
      : `- Sound: music is composed after you, its first beat at 0:00. Choose its tempo, between 60 and 140 BPM, put your cuts on its beats${speaks ? " except between two words someone says" : ""}, and write it in ${OUTPUTS}/${TEMPO_FILE} as {"bpm": 84}. ${speaks ? "Keep the voice of whoever speaks and cut every other sound" : "Leave the track silent"}.`,
    "",
    `Your budget is $${input.budgetUsd.toFixed(2)} at list prices, and the session stops dead there. Images you look at are most of the cost: use contact sheets, and open a full frame only to check a detail. Work on small copies, render the full size once you are satisfied. As soon as a version holds, write it out with its message, then improve it.`,
    "",
    "Before you finish, look at the Reel as the person who will receive it: a sheet of the whole, then full frames at the opening, at each text and at the end, beside the raw footage. Correct whatever you would be embarrassed to show: a soft or shaky shot, a cut that falls a moment too late, colours that are no longer theirs, a word hard to read, anything there only to fill.",
    "",
    `Write in ${OUTPUTS}/, with no subfolder:`,
    "- reel.mp4;",
    `- ${WORDS_FILE}: each text on screen, subtitles aside, in order: [{"id": "mot1", "label": "la phrase au milieu", "text": "…", "max": 24}] (label: which text it is, in a few French words; max: the most characters that fit); [] if there is none;`,
    `- ${KIT_FILE}: render.py and all it reads (fonts, measurements), without their files. They change a text by running, in a folder that holds the unpacked kit and their files, python3 render.py words.json reel.mp4: it takes every text from words.json, measures nothing again, downloads nothing. Run it once that way to check it;`,
    "- message.txt: one or two short sentences for them, in French, using « tu », without assuming their gender: what you made, and if an image was truly missing, what to film. No jargon, no file name.",
  ].join("\n");
}
