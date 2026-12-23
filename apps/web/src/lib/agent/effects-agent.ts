import "server-only";
import { createHash } from "node:crypto";
import { toFile } from "@anthropic-ai/sdk";
import {
  BRIEF_MAX,
  ANALYST_MODEL,
  brandProfileSchema,
  CHAT_MODEL,
  CLAUDE_MODEL,
  clipAnalysisSchema,
  COPY_SYSTEM,
  copyRubric,
  cutoutSchema,
  DIRECTOR_MIN_CENTS,
  DIRECTOR_MODEL,
  DIRECTOR_SYSTEM,
  directorBudgetCents,
  directorTask,
  EFFECT_ROUTER_PROMPT,
  effectRouteSchema,
  effectsBudgetCents,
  EFFECTS_MAX_ITERATIONS,
  EFFECTS_REPLAY_CENTS,
  EFFECTS_REPLAY_SYSTEM,
  effectsReplayTask,
  EFFECTS_SYSTEM,
  effectsMessage,
  effectsRubric,
  effectsTask,
  editPlanSchema,
  followedLine,
  momentsLine,
  isBaked,
  KIT_FILE,
  type MontageRoute,
  mp4Duration,
  readDirectorTempo,
  readEffectWords,
  memoryLines,
  signatureLines,
  reelLink,
  stolenStyleSchema,
  textDrawingWords,
  usdToEur,
  voiceTranscriptSchema,
  type ClipAnalysis,
  type EditPlan,
  type EffectRoute,
  type EffectsTaskInput,
  type EffectWord,
  TEMPO_FILE,
  WORDS_FILE,
} from "@fauve/agent";
import { outputFormat } from "@fauve/agent/answer";
import { anthropic, logClaudeCost } from "@/lib/agent/run";
import { costMeta } from "@/lib/cost-scope";
import { env } from "@/lib/env";
import { ensureCutouts } from "@/lib/render/cutout";
import { stealReelInSandbox, TRACK_MODELS } from "@/lib/render/sandbox";
import { postStyle } from "@/lib/steal";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { noteGap } from "@/lib/toolkit";

// The effects agent (packages/agent/src/effects.ts): one Opus agent with a Linux container
// of its own (Managed Agents) makes a Reel whose effect holds to what moves in her video.
// Her files go to Anthropic's container for the session (the same provider already reads
// their frames for the review) and leave the Files API, with the session, once its video
// is kept. The environment and the agent are made once and found again by their name.

const NAME = "simone-effects";
/** The director that remakes a Reel she sent, with her files (the workshop's copy mode), in the same environment. */
const COPY_NAME = "simone-copy";
/** The director of every new Reel (packages/agent/src/reel-director.ts), in the same environment. */
const DIRECTOR_NAME = "edith-director";
/** The longest the copy waits for her photos' cut-outs before its session starts (its step has 800 s in all). */
const CUTOUTS_WAIT_MS = 4 * 60_000;
/** The agent that draws an effect again with her words: its own script, run by a lighter model in the same environment. */
const REPLAY_NAME = "simone-effects-replay";
const MANAGED_AGENTS = "managed-agents-2026-04-01";
const MEDIA = "media";

/**
 * The container: ffmpeg and the libraries MediaPipe links, MediaPipe, OpenCV and Pillow, and
 * Google Fonts for the lettering; nothing else on the network. The Python packages are not
 * pinned: the container's own Python decides their versions (pins made for our tracker's
 * Python 3.13 failed there: « pip could not install numpy==2.5.4 »).
 */
const CONFIG = {
  type: "cloud" as const,
  networking: { type: "limited" as const, allow_package_managers: true, allowed_hosts: ["fonts.googleapis.com", "fonts.gstatic.com"] },
  packages: {
    apt: ["ffmpeg", "libegl1", "libgles2", "libgl1", "fonts-dejavu-core"],
    pip: ["mediapipe", "opencv-python-headless", "pillow"],
  },
};

const extension = (mime: string | null, kind: string) =>
  ({ "video/quicktime": "mov", "video/mp4": "mp4", "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/mp4": "m4a" })[
    (mime ?? "").split(";")[0]!.trim()
  ] ?? (kind === "image" ? "jpg" : kind === "audio" ? "mp3" : "mp4");

/**
 * Who makes her Reel: the effects agent when her request draws on what moves in her video,
 * else the chain. Sonnet reads her request; nothing is asked without a video, and a failed
 * reading leaves the Reel to the chain.
 */
export async function routeEffect(studioId: string, request: string | undefined, files: { videos: number; photos: number }, copied?: string | null): Promise<EffectRoute> {
  const chain = { agent: false, effect: "", why: "" };
  if ((!request?.trim() && !copied) || !files.videos) return chain;
  try {
    const response = await anthropic().beta.messages.parse({
      model: ANALYST_MODEL,
      max_tokens: 400,
      output_config: { effort: "low", format: outputFormat(effectRouteSchema) },
      system: EFFECT_ROUTER_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ demande: (request ?? "").slice(0, BRIEF_MAX), ...(copied ? { reel_recopie: copied } : {}), videos: files.videos, photos: files.photos }) }],
    });
    await logClaudeCost(studioId, response.usage, "effect_route", ANALYST_MODEL);
    return response.parsed_output ?? chain;
  } catch (error) {
    console.warn("effects: route not decided, the chain makes it", error);
    return chain;
  }
}

/**
 * Who makes a montage: a correction of a Reel an agent made goes back to it (the chain cannot correct a
 * finished video), a new Reel goes to the effects workshop when her request holds an effect on what moves
 * in her video (routeEffect; never when EFFECTS_AGENT is off), and to the director otherwise (« reel »); the
 * former chain makes it when REEL_DIRECTOR is off or without any file of hers.
 * Decided once, when the montage starts (her reply says how long it takes), and kept on the job.
 */
export async function effectRoute(studioId: string, input: { postId: string; correction: boolean; brief?: string | null; mediaIds?: string[] }): Promise<MontageRoute> {
  const db = supabaseAdmin();
  const { data: post } = await db.from("posts").select("kind, edit_plan_id, media_ids").eq("id", input.postId).eq("studio_id", studioId).maybeSingle();
  if (post?.kind !== "reel") return "chain";
  if (input.correction) {
    const current = post.edit_plan_id ? (await db.from("edit_plans").select("plan").eq("id", post.edit_plan_id as string).maybeSingle()).data : null;
    const plan = current?.plan as EditPlan | null;
    return !isBaked(plan) ? "chain" : plan!.baked!.by === "director" ? "reel" : "agent";
  }
  const ids = input.mediaIds?.length ? input.mediaIds : ((post.media_ids as string[] | null) ?? []);
  const { data: media } = ids.length ? await db.from("media_assets").select("kind").eq("studio_id", studioId).in("id", ids) : { data: [] };
  const videos = (media ?? []).filter((m) => m.kind === "video").length;
  // With her files, the director makes every Reel that is not the workshop's.
  const usual: MontageRoute = env("REEL_DIRECTOR") && media?.length ? "reel" : "chain";
  if (!env("EFFECTS_AGENT")) return usual;
  // The Reel she copies is part of her request: its moments (an effect after another) say what it takes.
  const followed = await postStyle(studioId, input.postId).catch(() => undefined);
  // One of Edith's own models is a composition the chain makes (its reference code is the motion designer's), cut-outs
  // at every frame included: never the workshop (a « Titre derrière toi » had gone there, at its price and its 10 to 30 min).
  if (followed?.house) return usual;
  // A Reel she sent to remake goes to the workshop's director only when it holds a real effect (routeEffect, below,
  // reads its moments): a simple one (a held message, cuts, cut-outs laid over) is remade by code, in the chain
  // (copyPlan), for the chain's price (Tristan: « réduire le nombre d'agents, améliorer la qualité mais garder les marges »).
  // What it makes with generative AI is never made: said, so that it does not send the Reel to the workshop.
  const copied = followed
    ? [momentsLine(followed.look), followed.look.generative ? `fait par IA générative, que personne ne refait : ${followed.look.generative}` : null].filter(Boolean).join(" ; ") || null
    : null;
  const route = await routeEffect(studioId, input.brief ?? undefined, { videos, photos: (media ?? []).length - videos }, copied);
  if (route.agent) {
    console.log("montage: effects agent", input.postId, route.effect, "—", route.why);
    // An effect the chain cannot make: noted, a gap that comes back becomes a tool (toolkit).
    await noteGap({ studioId, postId: input.postId, source: "effects", label: route.effect || "un effet sur sa vidéo", request: input.brief, detail: route.why });
  }
  return route.agent ? "agent" : usual;
}

/** The environment, created once and found again by name; it follows CONFIG. */
async function effectsEnvironment(): Promise<string> {
  const client = anthropic();
  let environment: string | undefined;
  for await (const e of client.beta.environments.list()) {
    if (e.name === NAME && !e.archived_at) environment = e.id;
  }
  // An update only reaches new containers: the sessions already running keep theirs.
  if (environment) await client.beta.environments.update(environment, { config: CONFIG });
  else environment = (await client.beta.environments.create({ name: NAME, config: CONFIG })).id;
  return environment;
}

/** An agent of the workshop, created once and found again by name, updated when its system prompt or its model changed. */
async function workshopAgent(name: string, model: { id: string; effort: "high" | "medium" | "low" }, system: string): Promise<string> {
  const client = anthropic();
  const definition = {
    model,
    system,
    // An unattended run in a sandbox with no secret and a closed network: its tools run without asking.
    tools: [
      {
        type: "agent_toolset_20260401" as const,
        default_config: { enabled: true, permission_policy: { type: "always_allow" as const } },
        configs: [
          { name: "web_fetch" as const, enabled: false },
          { name: "web_search" as const, enabled: false },
        ],
      },
    ],
  };
  for await (const a of client.beta.agents.list()) {
    if (a.name !== name || a.archived_at) continue;
    if (a.system !== system || a.model.id !== model.id) await client.beta.agents.update(a.id, { ...definition, version: a.version });
    return a.id;
  }
  return (await client.beta.agents.create({ name, ...definition })).id;
}

async function stored(path: string): Promise<Buffer> {
  const { data, error } = await supabaseAdmin().storage.from(MEDIA).download(path);
  if (!data) throw new Error(`effects: ${path}: ${error?.message ?? "missing"}`);
  return Buffer.from(await data.arrayBuffer());
}

/** A MediaPipe model, as the tracker pins it (by its checksum). */
async function model(m: (typeof TRACK_MODELS)[number]): Promise<Buffer> {
  const response = await fetch(m.url);
  if (!response.ok) throw new Error(`effects: ${m.file}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== m.sha256) throw new Error(`effects: ${m.file}: checksum`);
  return bytes;
}

/** A session at work: its id, the files it was given (deleted with it), the voice it was given (her media), her files by the names it knows them. */
export type EffectsSession = { session: string; files: string[]; voice: string | null; names: { name: string; media_id: string }[] };

/**
 * Her files under the names the agent knows them by: the ones its kit already uses, else their kind and
 * rank (« video1.mov », « photo2.jpg »), never a name another file keeps.
 */
function fileNames(kept: { name: string; media_id: string }[], files: { id: string; kind: "video" | "photo"; ext: string }[]): Map<string, string> {
  const names = new Map(files.flatMap((f) => kept.filter((k) => k.media_id === f.id).map((k) => [f.id, k.name] as const)));
  const taken = new Set([...kept.map((k) => k.name), ...names.values()]);
  const rank = { video: 0, photo: 0 };
  for (const f of files) {
    if (names.has(f.id)) continue;
    let name = "";
    do name = `${f.kind}${++rank[f.kind]}.${f.ext}`;
    while (taken.has(name));
    taken.add(name);
    names.set(f.id, name);
  }
  return names;
}

/**
 * Starts the agent on her Reel: her files (videos and photos), her voice over when the post
 * has one, the version she saw for a correction, her business, her charter and the Reel she
 * copies; it works on its own (effectsState, then collectEffects).
 */
export async function startEffectsSession(input: {
  studioId: string;
  postId: string;
  mediaIds: string[];
  request: string;
  /** A correction: the video she saw (the post's current render). */
  previousRender?: string | null;
  /** The most she can be charged for it (credits): the session's spending limit follows. */
  ceiling: number;
  /** The director of every new Reel makes it, not the effects workshop. */
  director?: boolean;
}): Promise<EffectsSession> {
  const director = Boolean(input.director);
  const rate = usdToEur(1, env("USD_TO_EUR"));
  const cents = director ? directorBudgetCents({ correction: Boolean(input.previousRender), ceiling: input.ceiling, usdToEur: rate }) : effectsBudgetCents(input.ceiling, rate);
  if (cents < (director ? DIRECTOR_MIN_CENTS : 100)) throw new Error("effects: budget too small for a session");
  const db = supabaseAdmin();
  const client = anthropic();
  const [environment, studio, brand, post, assets] = await Promise.all([
    effectsEnvironment(),
    db.from("studios").select("name, business_type, memory").eq("id", input.studioId).single(),
    db.from("brand_profiles").select("profile").eq("studio_id", input.studioId).order("version", { ascending: false }).limit(1).maybeSingle(),
    db.from("posts").select("voice_media_id, edit_plan_id, music").eq("id", input.postId).eq("studio_id", input.studioId).single(),
    input.mediaIds.length
      ? db.from("media_assets").select("id, kind, storage_path, original_path, stabilized, mime_type, duration").eq("studio_id", input.studioId).in("id", input.mediaIds)
      : Promise.resolve({ data: [] as { id: string; kind: string; storage_path: string; original_path: string | null; stabilized: unknown; mime_type: string | null; duration: number | null }[] }),
  ]);
  const media = input.mediaIds.flatMap((id) => (assets.data ?? []).filter((a) => a.id === id && (a.kind === "video" || a.kind === "image")));
  const followed = await postStyle(input.studioId, input.postId).catch(() => undefined);
  // A Reel she sent to remake (its style, then the model itself below): photos are enough for it.
  // (for the director: a Reel she sent, never one of Edith's own models).
  const copying = Boolean(followed && !followed.own && !(director && followed.house));
  if (!media.length || (!director && !copying && !media.some((m) => m.kind === "video"))) throw new Error("effects: no video to work on");
  const { data: analyses } = await db.from("clip_analyses").select("media_id, analysis").in("media_id", media.map((m) => m.id as string));
  const said = new Map<string, NonNullable<ClipAnalysis["words"]>>();
  const about = new Map(
    (analyses ?? []).flatMap((a) => {
      const read = clipAnalysisSchema.safeParse(a.analysis);
      if (read.success && read.data.words?.length) said.set(a.media_id as string, read.data.words);
      return read.success ? [[a.media_id as string, read.data.summary.slice(0, 300)]] : [];
    }),
  );
  const profile = brandProfileSchema.pick({ colors: true, fonts: true, tone: true, signature: true }).partial().catch({}).parse(brand.data?.profile ?? {});
  // A correction reworks the version she saw: its kit (its script, its measures) when it left one, her files under the same names.
  const seen = input.previousRender && post.data?.edit_plan_id ? (await db.from("edit_plans").select("plan").eq("id", post.data.edit_plan_id as string).maybeSingle()).data : null;
  const before = editPlanSchema.safeParse(seen?.plan).data?.baked;
  const kept = before?.files ?? [];

  // Her files, named by their order (« video1.mov », « photo2.jpg ») or as its kit names them, then her voice, the version she saw, the models.
  const kindOf = (m: (typeof media)[number]) => (m.kind === "video" ? ("video" as const) : ("photo" as const));
  const named = fileNames(kept, media.map((m) => ({ id: m.id as string, kind: kindOf(m), ext: extension(m.mime_type as string | null, m.kind as string) })));
  const uploads: { name: string; mount: string; bytes: () => Promise<Buffer> }[] = [];
  const names: EffectsSession["names"] = [];
  const files: EffectsTaskInput["files"] = media.map((m) => {
    const name = named.get(m.id as string)!;
    // The director works on the video as she filmed it, not on a copy steadied before.
    const path = director && m.stabilized && m.original_path ? (m.original_path as string) : (m.storage_path as string);
    uploads.push({ name, mount: `/${name}`, bytes: () => stored(path) });
    names.push({ name, media_id: m.id as string });
    const spoken = director ? said.get(m.id as string) : undefined;
    const words = spoken ? `${name.replace(/\.[a-z0-9]+$/i, "")}.mots.json` : undefined;
    if (words) uploads.push({ name: words, mount: `/${words}`, bytes: async () => Buffer.from(JSON.stringify(spoken)) });
    return { name, kind: kindOf(m), seconds: m.kind === "video" && m.duration !== null ? Number(m.duration) : null, about: about.get(m.id as string) ?? null, ...(words ? { words } : {}) };
  });
  let voice: EffectsTaskInput["voice"] = null;
  if (post.data?.voice_media_id) {
    const { data: asset } = await db.from("media_assets").select("storage_path, mime_type, transcript").eq("id", post.data.voice_media_id as string).maybeSingle();
    const transcript = voiceTranscriptSchema.safeParse(asset?.transcript);
    if (asset && transcript.success) {
      const name = kept.find((k) => k.media_id === post.data!.voice_media_id)?.name ?? `voix.${extension(asset.mime_type as string | null, "audio")}`;
      uploads.push({ name, mount: `/${name}`, bytes: () => stored(asset.storage_path as string) });
      names.push({ name, media_id: post.data.voice_media_id as string });
      uploads.push({ name: "voix.json", mount: "/voix.json", bytes: async () => Buffer.from(JSON.stringify(transcript.data.words)) });
      voice = { name, words: "voix.json", seconds: transcript.data.duration, text: transcript.data.text };
    }
  }
  if (input.previousRender) uploads.push({ name: "avant.mp4", mount: "/avant.mp4", bytes: () => stored(input.previousRender!) });
  const kit = input.previousRender && before?.kit ? before.kit : null;
  if (kit) {
    uploads.push({ name: KIT_FILE, mount: `/${KIT_FILE}`, bytes: () => stored(kit) });
    uploads.push({ name: WORDS_FILE, mount: `/${WORDS_FILE}`, bytes: async () => Buffer.from(JSON.stringify(before?.words ?? [])) });
  }
  for (const m of TRACK_MODELS) uploads.push({ name: m.file, mount: `/models/${m.file}`, bytes: () => model(m) });
  const copy = copying && followed ? await copyMaterial(input.studioId, followed.inspiration_id, files, media, uploads, !director) : null;

  const given: EffectsTaskInput = {
    request: input.request,
    studio: {
      name: (studio.data?.name as string | null) ?? "",
      business: (studio.data?.business_type as string | null) ?? null,
      facts: memoryLines(studio.data?.memory).slice(0, 12),
      tone: profile.tone ?? null,
    },
    brand: { colors: profile.colors ?? [], fonts: profile.fonts ?? [], signature: signatureLines(profile.signature) },
    files,
    voice,
    // A model Edith picked on its own for an earlier launch is not something she loves.
    copied: followed && !(director && followed.picked) ? followedLine(followed) : null,
    copy,
    previous: input.previousRender ? { name: "avant.mp4", kit: Boolean(kit) } : null,
    models: TRACK_MODELS.map((m) => m.file),
    budgetUsd: cents / 100,
  };
  const keepsSound = (post.data?.music as { mode?: string } | null)?.mode === "model";
  const task = director ? directorTask({ ...given, keepsSound }) : effectsTask(given);

  // The director of every Reel, the workshop's copy director or its effects agent: the same environment, each with its own system prompt.
  const agent = director
    ? await workshopAgent(DIRECTOR_NAME, { id: DIRECTOR_MODEL, effort: "medium" }, DIRECTOR_SYSTEM)
    : copy
      ? await workshopAgent(COPY_NAME, { id: CLAUDE_MODEL, effort: "high" }, COPY_SYSTEM)
      : await workshopAgent(NAME, { id: CLAUDE_MODEL, effort: "high" }, EFFECTS_SYSTEM);
  const rubric = copy ? copyRubric({ voice: Boolean(voice), model: Boolean(copy.model) }) : effectsRubric({ voice: Boolean(voice) });
  const uploaded: string[] = [];
  try {
    const resources = [];
    for (const u of uploads) {
      const file = await client.files.upload({ file: await toFile(await u.bytes(), u.name) });
      uploaded.push(file.id);
      resources.push({ type: "file" as const, file_id: file.id, mount_path: u.mount });
    }
    const session = await client.beta.sessions.create({
      agent,
      environment_id: environment,
      title: `Reel ${input.postId}`,
      resources,
      budget: { type: "limit", max_list_cost: { amount: String(cents), currency: "USD" } },
      // The director looks at its own Reel: a grader on top would take its budget from the Reel.
      initial_events: director
        ? [{ type: "user.message", content: [{ type: "text", text: task }] }]
        : [{ type: "user.define_outcome", description: task, rubric: { type: "text", content: rubric }, max_iterations: EFFECTS_MAX_ITERATIONS }],
      metadata: { studio: input.studioId, post: input.postId },
    });
    return { session: session.id, files: uploaded, voice: voice ? (post.data!.voice_media_id as string) : null, names };
  } catch (error) {
    // Nothing of hers stays at Anthropic when the session could not start.
    await Promise.all(uploaded.map((id) => client.files.delete(id).catch(() => undefined)));
    throw error;
  }
}

/**
 * What the copy director gets besides her files: the model itself, taken again from its link (a small copy to watch and
 * measure, never kept), its cuts measured on it (else the ones measured when it was read), its lettering, and her photos'
 * subjects cut out (made now when they are not yet, unless `cut` is false: only those already made), each added to the uploads.
 */
async function copyMaterial(
  studioId: string,
  inspirationId: string,
  files: EffectsTaskInput["files"],
  media: { id: unknown; kind: unknown }[],
  uploads: { name: string; mount: string; bytes: () => Promise<Buffer> }[],
  cut = true,
): Promise<NonNullable<EffectsTaskInput["copy"]>> {
  const db = supabaseAdmin();
  const { data: row } = await db.from("inspirations").select("url, style").eq("id", inspirationId).eq("studio_id", studioId).maybeSingle();
  const style = stolenStyleSchema.safeParse(row?.style);
  let cuts = style.success ? style.data.measures.cuts : [];
  let duration = style.success ? style.data.measures.duration : 0;
  let model: string | null = null;
  const link = typeof row?.url === "string" ? reelLink(row.url) : null;
  if (link) {
    const id = `copy-${createHash("sha1").update(`${inspirationId}${Date.now()}`).digest("hex").slice(0, 12)}`;
    const taken = await stealReelInSandbox(id, { link: link.url }).catch(() => null);
    if (taken && !("miss" in taken)) {
      model = "modele.mp4";
      const video = taken.video;
      uploads.push({ name: model, mount: `/${model}`, bytes: async () => video });
      cuts = taken.cuts;
      duration = taken.duration;
    } else console.warn("copy: the model could not be taken again, its reading and cuts stand", inspirationId);
  }
  // Her photos' subjects, cut out once (the cut-out sandbox), named after the photo they come from.
  const photos = media.filter((m) => m.kind === "image").map((m) => m.id as string);
  // Waited for a few minutes at most (one photo at a time in their sandbox): the ones made by then are given, the step goes on.
  if (cut) await Promise.race([
    ensureCutouts(studioId, photos).catch((error: unknown) => console.warn("copy: cut-outs not made", error)),
    new Promise((resolve) => setTimeout(resolve, CUTOUTS_WAIT_MS)),
  ]);
  const { data: made } = photos.length ? await db.from("media_assets").select("id, cutout").in("id", photos) : { data: [] };
  const cutouts: NonNullable<EffectsTaskInput["copy"]>["cutouts"] = [];
  for (const c of made ?? []) {
    const read = cutoutSchema.safeParse(c.cutout);
    const of = files[media.findIndex((m) => m.id === c.id)]?.name;
    if (!read.success || !of) continue;
    const name = `${of.replace(/\.[a-z0-9]+$/i, "")}_detoure.webp`;
    uploads.push({ name, mount: `/${name}`, bytes: () => stored(read.data.path) });
    cutouts.push({ name, of });
  }
  return {
    model,
    cuts,
    duration,
    font: style.success ? (style.data.look.text.font ?? null) : null,
    drawing: style.success ? textDrawingWords(style.data.look.text) : null,
    cutouts,
  };
}

export type EffectsState = {
  /** The session stopped: its outcome is known (its video, if any, can be collected). */
  stopped: boolean;
  /** Why it went idle (end_turn, budget_reached, retries_exhausted…), when it did. */
  stop: string | null;
  /** The grader was satisfied with the last version. */
  satisfied: boolean;
  /** The session's status as the API says it (running, idle, terminated…), and its grader's rounds so far. */
  status: string;
  rounds: number;
  costUsd: number | null;
  activeSeconds: number | null;
  usage: Record<string, unknown>;
};

/** Where a session is: stopped or not, the grader's last word, what it has cost so far. */
export async function effectsState(sessionId: string): Promise<EffectsState> {
  const client = anthropic();
  const session = await client.beta.sessions.retrieve(sessionId);
  let stop: string | null = null;
  if (session.status === "idle") {
    for await (const e of client.beta.sessions.events.list(sessionId, { order: "desc", limit: 5, types: ["session.status_idle"] })) {
      if (e.type === "session.status_idle") stop = e.stop_reason.type;
      break;
    }
  }
  const last = session.outcome_evaluations.at(-1);
  return {
    // Waiting on a tool confirmation is not stopped (the agent's tools never ask, but a pause must not end the Reel).
    stopped: session.status === "terminated" || (session.status === "idle" && stop !== "requires_action"),
    stop,
    satisfied: last?.result === "satisfied",
    status: String(session.status),
    rounds: session.outcome_evaluations.length,
    costUsd: session.usage.list_cost ? Number(session.usage.list_cost.amount) / 100 : null,
    activeSeconds: session.usage.active_seconds ?? null,
    usage: session.usage as unknown as Record<string, unknown>,
  };
}

/** Its kit's largest size kept (its script, its measures, its masks): bigger, her texts change by asking Edith. */
const KIT_MAX_BYTES = 300 * 1024 * 1024;

export type EffectsOutput = {
  mp4: Buffer;
  seconds: number;
  message: string | null;
  notes: string | null;
  /** The tempo the director cut on, for the music. */
  tempo?: number;
  /** Its kit and the texts it draws, when it left both: she changes the texts herself (null otherwise). */
  kit: { tar: Buffer; words: EffectWord[] } | null;
};

/** What the session wrote out: its video (null when there is none or it cannot be read), its words for her, its notes. */
export async function collectEffects(sessionId: string, given: string[]): Promise<EffectsOutput | null> {
  const client = anthropic();
  const out = new Map<string, string>();
  // The index of the session's files lags its end by a few seconds.
  for (let attempt = 0; attempt < 3 && !out.has("reel.mp4"); attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 3000));
    for await (const f of client.beta.files.list({ scope_id: sessionId, betas: [MANAGED_AGENTS] })) {
      // The session's scope also lists the files it was given, which cannot be downloaded back.
      if (f.downloadable === false || given.includes(f.id)) continue;
      out.set(f.filename.split("/").pop()!, f.id);
    }
  }
  const reel = out.get("reel.mp4");
  if (!reel) return null;
  const text = async (name: string) => {
    const id = out.get(name);
    return id ? (await client.files.download(id)).text().catch(() => null) : null;
  };
  const mp4 = Buffer.from(await (await client.files.download(reel)).arrayBuffer());
  const seconds = mp4Duration(mp4);
  if (!seconds) return null;
  return { mp4, seconds, message: effectsMessage(await text("message.txt")), notes: (await text("notes.md"))?.slice(0, 4000) ?? null, tempo: readDirectorTempo(await text(TEMPO_FILE)), kit: await kitOf(out, await text(WORDS_FILE)) };
}

/** The kit a replay corrected to run (its words are hers): its bytes, or null when it left the kit as it was. */
export async function correctedKit(sessionId: string, given: string[]): Promise<Buffer | null> {
  const client = anthropic();
  for await (const f of client.beta.files.list({ scope_id: sessionId, betas: [MANAGED_AGENTS] })) {
    if (f.downloadable === false || given.includes(f.id) || f.filename.split("/").pop() !== KIT_FILE) continue;
    const tar = Buffer.from(await (await client.files.download(f.id)).arrayBuffer());
    return tar.length > 0 && tar.length <= KIT_MAX_BYTES && tar[0] === 0x1f && tar[1] === 0x8b ? tar : null;
  }
  return null;
}

/**
 * Her words on an effect the agent made: a short session in the same environment (her files only ever in a
 * container of their own) where a lighter model unpacks its kit, gives it her files under the names it
 * knows and her new words, and runs its render script. Nothing is designed again; effectsState and
 * collectEffects follow it like the agent's own session.
 */
export async function startReplaySession(input: { studioId: string; postId: string; plan: EditPlan; words: EffectWord[] }): Promise<EffectsSession> {
  const baked = input.plan.baked;
  if (!baked?.kit || !baked.files?.length) throw new Error("effects: no kit to draw the words again");
  const db = supabaseAdmin();
  const client = anthropic();
  const environment = await effectsEnvironment();
  const agent = await workshopAgent(REPLAY_NAME, { id: CHAT_MODEL, effort: "medium" }, EFFECTS_REPLAY_SYSTEM);
  const ids = baked.files.map((f) => f.media_id);
  const { data: assets } = await db.from("media_assets").select("id, storage_path, original_path, stabilized, transcript").eq("studio_id", input.studioId).in("id", ids);
  const uploads: { name: string; mount: string; bytes: () => Promise<Buffer> }[] = [
    { name: KIT_FILE, mount: `/${KIT_FILE}`, bytes: () => stored(baked.kit!) },
    { name: WORDS_FILE, mount: `/${WORDS_FILE}`, bytes: async () => Buffer.from(JSON.stringify(input.words)) },
  ];
  for (const f of baked.files) {
    const asset = (assets ?? []).find((a) => a.id === f.media_id);
    if (!asset) throw new Error(`effects: ${f.name} is gone (her file)`);
    // The same file as its script was written for (the director works on the video as she filmed it).
    const path = baked.by === "director" && asset.stabilized && asset.original_path ? (asset.original_path as string) : (asset.storage_path as string);
    uploads.push({ name: f.name, mount: `/${f.name}`, bytes: () => stored(path) });
    // Her voice comes with its words timed, as the agent had them.
    const transcript = f.media_id === input.plan.voice?.media_id ? voiceTranscriptSchema.safeParse(asset.transcript) : null;
    if (transcript?.success) uploads.push({ name: "voix.json", mount: "/voix.json", bytes: async () => Buffer.from(JSON.stringify(transcript.data.words)) });
  }
  const uploaded: string[] = [];
  try {
    const resources = [];
    for (const u of uploads) {
      const file = await client.files.upload({ file: await toFile(await u.bytes(), u.name) });
      uploaded.push(file.id);
      resources.push({ type: "file" as const, file_id: file.id, mount_path: u.mount });
    }
    const session = await client.beta.sessions.create({
      agent,
      environment_id: environment,
      title: `Mots ${input.postId}`,
      resources,
      budget: { type: "limit", max_list_cost: { amount: String(EFFECTS_REPLAY_CENTS), currency: "USD" } },
      initial_events: [{ type: "user.message", content: [{ type: "text", text: effectsReplayTask(baked.files.map((f) => f.name)) }] }],
      metadata: { studio: input.studioId, post: input.postId, replay: "words" },
    });
    return { session: session.id, files: uploaded, voice: input.plan.voice?.media_id ?? null, names: baked.files };
  } catch (error) {
    await Promise.all(uploaded.map((id) => client.files.delete(id).catch(() => undefined)));
    throw error;
  }
}

/** Why a replay could not draw her words, in its one sentence (erreur.txt), when it wrote one. */
export async function replayError(sessionId: string, given: string[]): Promise<string | null> {
  const client = anthropic();
  for await (const f of client.beta.files.list({ scope_id: sessionId, betas: [MANAGED_AGENTS] })) {
    if (f.downloadable === false || given.includes(f.id) || f.filename.split("/").pop() !== "erreur.txt") continue;
    const text = await (await client.files.download(f.id)).text().catch(() => "");
    return text.replace(/\s+/g, " ").trim().slice(0, 300) || null;
  }
  return null;
}

/** Its kit and its words, as it left them: none when one is missing, unreadable or too big (her texts then change by asking Edith). */
async function kitOf(out: Map<string, string>, words: string | null): Promise<EffectsOutput["kit"]> {
  const id = out.get(KIT_FILE);
  const read = readEffectWords(words);
  if (!id || !read) return null;
  try {
    const tar = Buffer.from(await (await anthropic().files.download(id)).arrayBuffer());
    // gzip's two first bytes: a kit that is not one is left out.
    return tar.length > 0 && tar.length <= KIT_MAX_BYTES && tar[0] === 0x1f && tar[1] === 0x8b ? { tar, words: read } : null;
  } catch (error) {
    console.warn("effects: kit not downloaded", error);
    return null;
  }
}

/** The session's spend at list prices, logged on the studio once it is over (the agent's, or a replay of her words). */
export async function logEffectsCost(studioId: string, postId: string, sessionId: string, state: EffectsState, purpose: "effects_agent" | "effects_replay" | "reel_director" = "effects_agent") {
  if (state.costUsd === null) return;
  const usage = state.usage as { input_tokens?: number; output_tokens?: number };
  const { error } = await supabaseAdmin()
    .from("cost_events")
    .insert({
      studio_id: studioId,
      kind: "llm",
      provider: "anthropic",
      units: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
      cost_eur: usdToEur(state.costUsd, env("USD_TO_EUR")),
      // Counted for its montage: the director's Reel is charged on what it cost (chargeOf).
      meta: costMeta({
        model: purpose === "effects_replay" ? CHAT_MODEL : purpose === "reel_director" ? DIRECTOR_MODEL : CLAUDE_MODEL,
        purpose,
        post_id: postId,
        session: sessionId,
        usage: state.usage,
        active_seconds: state.activeSeconds,
        cost_usd: state.costUsd,
      }),
    });
  if (error) console.error("cost_events insert failed", error.message);
}

/** Her files leave the Files API and the session (its container and history) is deleted: nothing of hers stays. */
export async function endEffectsSession(sessionId: string, files: string[]) {
  const client = anthropic();
  await Promise.all(files.map((id) => client.files.delete(id).catch(() => undefined)));
  // A session still running is stopped first: a deleted session keeps nothing.
  await client.beta.sessions.events.send(sessionId, { events: [{ type: "user.interrupt" }] }).catch(() => undefined);
  await client.beta.sessions.delete(sessionId).catch((error: unknown) => console.warn("effects: session not deleted", sessionId, error));
}
