"use server";

import {
  BUSY_TEXT,
  creationPhase,
  DEFAULT_EFFORT,
  EFFECT_MINUTES,
  EFFORTS,
  effortSchema,
  voiceIn,
  imaginedBrief,
  JOB_STALE_MINUTES,
  validatedPlanBrief,
  MAX_MONTAGE_FILES,
  postKindSchema,
  offersLine,
  packLine,
  type CreationPhase,
  type Effort,
  type PostKind,
} from "@fauve/agent";
import { after } from "next/server";
import { z } from "zod";
import { createPost } from "@/app/(app)/calendrier/actions";
import { effectRoute } from "@/lib/agent/effects-agent";
import { studioAccess } from "@/lib/billing/access";
import { acceptQuote, createMontageQuote, pricedAsEffect } from "@/lib/credits";
import { env } from "@/lib/env";
import { queueWait } from "@/lib/montage-queue";
import { startMontage } from "@/lib/montage-start";
import { isFirstReel } from "@/lib/onboarding";
import { linkOfferPost } from "@/lib/house-ideas";
import { followSound } from "@/lib/sound-follow";
import { pendingSteal } from "@/lib/steal";
import { getStudioContext } from "@/lib/studio";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ensureClipAnalysis } from "@/lib/video/analyze";
import { photoRegions } from "@/lib/video/regions";
import { ownVoiceOf } from "@/lib/voice-clone";

// « C'est parti » on the Créer screen, once she said what she imagines (or gave a ref): her
// new files join her library, the publication is created (where it goes, and for a Reel
// with or without a voice over, as she chose), and a Reel starts at once (her tap is her
// yes; charged on delivery, like any montage).
// The other formats go on with Edith in the chat, who writes their texts.

const uploadSchema = z.object({ path: z.string().max(300), mime: z.string().max(100), size: z.number().int().positive() });
const launchSchema = z.object({
  kind: postKindSchema,
  date: z.string().max(10),
  time: z.string().max(5),
  /** What she imagines (the scenario, an offer, a message), in her words. */
  idea: z.string().max(500),
  /** The plan Edith said back and she validated (« La proposition »): the montage follows it. */
  plan: z.object({ title: z.string().max(80), points: z.array(z.string().max(300)).min(1).max(8), why: z.string().max(400) }).optional(),
  /** In the order she picked them: from her library, or just sent (already in Storage). */
  items: z.array(z.union([z.object({ media: z.uuid() }), z.object({ upload: uploadSchema })])).min(1).max(MAX_MONTAGE_FILES),
  /** A Reel's voice over: as the studio's setting (auto), none, or one of Edith's voices. */
  voice: z.union([z.literal("auto"), z.literal("off"), z.string().regex(/^[A-Za-z0-9]{10,40}$/)]).default("auto"),
  /** Where it goes (TikTok only takes a Reel); by default the usual places. */
  platforms: z.array(z.enum(["instagram", "tiktok"])).min(1).max(2).optional(),
  /** A Reel made like another (« Steal »): the one she chose on this screen (its inspiration), or true for the one she sent Edith, false for her own style. */
  copy: z.union([z.uuid(), z.boolean()]).default(true),
  /** The ideas she chose one from (« Regarde nos idées », idea_offers): its post is kept on it, and dressed in her charter. */
  ideaOffer: z.uuid().optional(),
  /** A carousel or a post she likes, as captures or a screen recording of it (Instagram does not open a carousel's link to us): its form is followed, never its words. */
  refs: z.array(uploadSchema).max(4).default([]),
  /** A Reel cut on a sound she picked on the page Sons: the link of a Reel that uses it (she adds it from there in Instagram), its name. */
  sound: z
    .object({
      link: z.string().url().max(600),
      title: z.string().max(200),
      artist: z.string().max(200).optional(),
      audioId: z.string().regex(/^\d{5,25}$/).optional(),
    })
    .optional(),
});

export type LaunchInput = z.input<typeof launchSchema>;

export type LaunchResult =
  | {
      ok: true;
      postId: string;
      title: string;
      kind: PostKind;
      mediaIds: string[];
      /** The captures of the carousel or post she likes, for Edith (design_carousel example_media_ids). */
      refIds: string[];
      /** A Reel: the montage that started, to follow on the working screen (effect: the effects agent makes it). */
      montage: { quoteId: string; effort: Effort; minutes: string; music: boolean; effect: boolean } | null;
    }
  | { ok: false; error: string; locked?: "subscribe" | "credits"; postId?: string };

/** A Reel to copy that she gave on this screen: one of this studio's inspirations. */
async function ownInspiration(studioId: string, id: string): Promise<{ id: string } | null> {
  const { data } = await supabaseAdmin().from("inspirations").select("id").eq("id", id).eq("studio_id", studioId).maybeSingle();
  return data ? { id: data.id as string } : null;
}

export async function launchCreation(input: LaunchInput): Promise<LaunchResult> {
  const parsed = launchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choisis au moins une photo ou une vidéo." };
  const { kind, date, time, items, platforms, copy } = parsed.data;
  const sound = kind === "reel" ? parsed.data.sound : undefined;
  // A sound added in Instagram plays over the Reel: no voice over with it.
  const voice = sound ? "off" : parsed.data.voice;
  const refs = kind === "reel" ? [] : parsed.data.refs;
  const idea = parsed.data.idea.trim();
  const plan = parsed.data.plan;
  const { member } = await getStudioContext();
  if (!member) return { ok: false, error: "Ton numéro n’est relié à aucun studio." };
  const studioId = member.studio.id;

  // Nothing is made before a subscription; without credits, no Reel (texts on photos are free). What
  // she asked is kept and starts on its own once she has subscribed or moved up (launchPendingCreation).
  const access = await studioAccess(studioId);
  // A rush: the day's spending brake for studios not subscribed (brakes.ts).
  if (access.reason === "busy") return { ok: false, error: BUSY_TEXT };
  if (!access.create && (access.reason === "subscribe" || kind === "reel")) {
    await supabaseAdmin().from("studios").update({ pending_creation: { input: parsed.data, at: new Date().toISOString() } }).eq("id", studioId);
    return access.reason === "subscribe"
      ? { ok: false, locked: "subscribe", error: `Ton plan est prêt. Choisis ton abonnement (${offersLine()}) : je lance ton Reel dès que c’est fait.` }
      : { ok: false, locked: "credits", error: `Tu as utilisé tes crédits. Prends « ${packLine()} » ou passe à l’offre au-dessus, et je lance ton Reel aussitôt ; sinon ils reviennent à ton renouvellement.` };
  }

  // What she imagines, or a ref: the Reel to copy, the model of this Reel only (one shot). Edith asks before she makes anything.
  const copying = kind !== "reel" || copy === false ? null : typeof copy === "string" ? await ownInspiration(studioId, copy) : await pendingSteal(studioId).catch(() => null);
  if (!idea && !plan && !copying && !refs.length && !sound) return { ok: false, error: kind === "reel" ? "Dis-moi ce que tu imagines pour ce Reel, ou montre-moi une ref." : "Dis-moi ce que tu imagines, ou montre-moi une ref." };

  // Her new files become her library's, read once in the background (ready for the montage).
  const db = supabaseAdmin();
  const mediaIds: string[] = [];
  for (const item of items) {
    if ("media" in item) {
      mediaIds.push(item.media);
      continue;
    }
    const file = item.upload;
    if (!file.path.startsWith(`${studioId}/chat/`) || file.path.includes("..") || !/^(image|video)\//.test(file.mime)) {
      return { ok: false, error: "Un des fichiers n’est pas une photo ou une vidéo." };
    }
    const video = file.mime.startsWith("video/");
    const asset = await db
      .from("media_assets")
      .insert({ studio_id: studioId, storage_path: file.path, kind: video ? "video" : "image", source: "web_upload", mime_type: file.mime, size_bytes: file.size })
      .select("id")
      .single();
    if (asset.error) return { ok: false, error: "Un fichier n’a pas pu être ajouté. Réessaie." };
    const mediaId = asset.data.id as string;
    mediaIds.push(mediaId);
    after(() => (video ? ensureClipAnalysis(studioId, mediaId) : photoRegions(studioId, mediaId)).then(() => undefined, (e: unknown) => console.warn("create: file read failed", e)));
  }

  // The captures of the post she likes: images of hers for Edith to look at, never published.
  const refIds: string[] = [];
  for (const file of refs) {
    if (!file.path.startsWith(`${studioId}/chat/`) || file.path.includes("..") || !/^(image|video)\//.test(file.mime)) {
      return { ok: false, error: "Ta ref doit être une capture ou une vidéo." };
    }
    const asset = await db
      .from("media_assets")
      .insert({ studio_id: studioId, storage_path: file.path, kind: file.mime.startsWith("video/") ? "video" : "image", source: "web_upload", mime_type: file.mime, size_bytes: file.size })
      .select("id")
      .single();
    if (asset.error) return { ok: false, error: "Ta ref n’a pas pu être ajoutée. Réessaie." };
    refIds.push(asset.data.id as string);
  }

  const created = await createPost({ kind, date, time, intention: idea || plan?.title || "", mediaIds, inspirationId: copying?.id });
  if (!created.ok) return created;
  // Made in one of our ideas she chose: the offer keeps its post (before the montage reads it, for her charter).
  if (kind === "reel" && copying && parsed.data.ideaOffer) await linkOfferPost(studioId, parsed.data.ideaOffer, created.id);
  // Her choices, before anything is made: where it goes, and the voice over of a Reel.
  const where = platforms ? [...new Set(platforms.filter((p) => p === "instagram" || kind === "reel"))] : [];
  // One of Edith's voices, or her own clone.
  const chosenVoice = kind === "reel" && voice !== "auto" && voice !== "off" ? voiceIn(voice, await ownVoiceOf(studioId)) : undefined;
  const spoken = kind === "reel" && voice !== "auto" ? (voice === "off" ? { mode: "off" as const } : chosenVoice ? { mode: "on" as const, voice_id: chosenVoice.id } : null) : null;
  if (where.length || spoken) {
    const patch = { ...(where.length ? { platforms: where } : {}), ...(spoken ? { voice_over: spoken } : {}) };
    const { error } = await db.from("posts").update(patch).eq("id", created.id).eq("studio_id", studioId);
    if (error) console.warn("create: choices not saved", error.message);
  }
  if (kind !== "reel") return { ok: true, postId: created.id, title: created.title, kind, mediaIds, refIds, montage: null };

  // Its sound: the one she picked (cut on its beats). The sound of an Instagram Reel she copies is settled once the
  // montage starts, its voice known (settleReelSound): kept when nobody speaks on it and no voice goes on hers.
  if (sound) {
    const followed = await followSound(studioId, created.id, sound.link, { title: sound.title, artist: sound.artist, audioId: sound.audioId }).catch(() => null);
    if (!followed?.ok) console.warn("create: sound not followed", followed?.why);
  }

  // The level of care of the studio (Réglages); her first Reel gets its made-to-measure animations, as in the chat.
  const { data: studio } = await db.from("studios").select("montage_effort").eq("id", studioId).single();
  const effort = effortSchema.catch(DEFAULT_EFFORT).parse(studio?.montage_effort);
  const scenes = (await isFirstReel(studioId, created.id)) ? 2 : 1;
  const quote = await createMontageQuote({
    studioId,
    postId: created.id,
    mediaIds,
    brief:
      [imaginedBrief(idea), plan ? validatedPlanBrief(plan) : undefined, sound ? `Calé sur le son « ${sound.title} »${sound.artist ? ` de ${sound.artist}` : ""}, qu'elle ajoute dans Instagram en le publiant : chaque coupe sur un de ses temps.` : undefined]
        .filter(Boolean)
        .join("\n\n") || undefined,
    correction: false,
    maxNewScenes: scenes,
    effort,
  });
  if ("error" in quote) {
    return { ok: false, locked: "credits", postId: created.id, error: "Il ne te reste pas assez de crédits pour ce Reel : je l’ai gardé comme idée dans ta grille." };
  }
  const accepted = await acceptQuote(studioId, quote.id, new Date(), { immediate: true });
  if ("error" in accepted) return { ok: false, postId: created.id, error: accepted.error };
  // Who makes it, decided now so the working screen shows its steps and its time (the job keeps it).
  const route = await effectRoute(studioId, { postId: created.id, correction: false, brief: accepted.brief, mediaIds }).catch(() => undefined);
  // Delivered in the app and on WhatsApp (she may close the app meanwhile).
  // What she wrote on this screen and the plan she validated, kept as the Reel's first request (a later correction reads it too).
  const request = [
    ...(idea.trim() ? [{ who: "elle" as const, text: idea.trim() }] : []),
    ...(plan ? [{ who: "simone" as const, text: validatedPlanBrief(plan) }] : []),
  ];
  after(() => startMontage(studioId, accepted, { notify: true, route, request: { via: "create", lines: request } }));
  const level = quote.effort ?? effort;
  const effect = route === "agent" || route === "reel";
  return {
    ok: true,
    postId: created.id,
    title: created.title,
    kind,
    mediaIds,
    refIds: [],
    montage: { quoteId: quote.id, effort: level, minutes: effect ? EFFECT_MINUTES : EFFORTS[level].minutes, music: Boolean(env("ELEVENLABS_API_KEY")), effect },
  };
}

export type CreationProgress = {
  phase: CreationPhase;
  /** The effects agent makes this Reel: its steps and its time (creationSteps with effect). */
  effect: boolean;
  done: boolean;
  failed: boolean;
  /** Waiting its turn in a rush (montage-queue.ts): in how many minutes it should be ready. */
  waiting: number | null;
  /** The Reel's length once made. */
  seconds: number | null;
};

/** Never started this long after the tap: the job was lost. */
const START_MS = 4 * 60_000;

/** Where the Reel launched from the Créer screen stands, for its working screen. */
export async function creationProgress(quoteId: string, postId: string): Promise<CreationProgress | null> {
  if (!z.uuid().safeParse(quoteId).success || !z.uuid().safeParse(postId).success) return null;
  const { member } = await getStudioContext();
  if (!member) return null;
  const studioId = member.studio.id;
  const db = supabaseAdmin();
  const [quote, job, post] = await Promise.all([
    db.from("credit_quotes").select("stage, created_at, params").eq("id", quoteId).eq("studio_id", studioId).maybeSingle(),
    db.from("studio_jobs").select("finished_at, failed, updated_at").eq("id", quoteId).eq("studio_id", studioId).maybeSingle(),
    db.from("posts").select("media_ids, render_id").eq("id", postId).eq("studio_id", studioId).maybeSingle(),
  ]);
  if (!quote.data || !post.data) return null;
  const stage = (quote.data.stage as string | null) ?? null;
  const ids = (post.data.media_ids as string[] | null) ?? [];
  const videos = ids.length ? ((await db.from("media_assets").select("analysis_status").in("id", ids).eq("kind", "video")).data ?? []) : [];
  const watched = videos.every((v) => v.analysis_status === "done");
  const now = Date.now();
  const finished = Boolean(job.data?.finished_at);
  // No news for a long while, or never started: it died (nothing is charged).
  const silent = job.data ? !finished && now - new Date(job.data.updated_at as string).getTime() > JOB_STALE_MINUTES * 60_000 : now - new Date(quote.data.created_at as string).getTime() > START_MS;
  const failed = Boolean(job.data?.failed) || (silent && stage !== "delivered");
  const done = !failed && (stage === "delivered" || finished);
  const waiting = !done && !failed && stage === "waiting" ? await queueWait(quoteId).catch(() => null) : null;
  const render = done && post.data.render_id ? (await db.from("renders").select("duration_ms").eq("id", post.data.render_id as string).maybeSingle()).data : null;
  return {
    phase: creationPhase(stage, watched),
    effect: pricedAsEffect(quote.data.params),
    done,
    failed,
    waiting,
    seconds: render?.duration_ms ? Math.round((render.duration_ms as number) / 1000) : null,
  };
}

/** What she launched from « Créer » before subscribing (or with no credits left) waits this long. */
const PENDING_MS = 2 * 24 * 3600_000;

/**
 * Launches what she asked from « Créer » before she could (no subscription yet, or no credits):
 * called on her return from Checkout and after a move up. Taken once; a stale one is dropped.
 */
export async function launchPendingCreation(): Promise<LaunchResult | null> {
  const { member } = await getStudioContext();
  if (!member) return null;
  const db = supabaseAdmin();
  const { data } = await db.from("studios").select("pending_creation").eq("id", member.studio.id).single();
  const pending = z.object({ input: z.unknown(), at: z.string() }).safeParse(data?.pending_creation);
  if (!pending.success) return null;
  // Taken once (a second return from Checkout finds it gone): the update returns the row it changed.
  const { data: taken } = await db.from("studios").update({ pending_creation: null }).eq("id", member.studio.id).eq("pending_creation->>at", pending.data.at).select("id");
  if (!taken?.length || Date.now() - Date.parse(pending.data.at) > PENDING_MS) return null;
  return launchCreation(pending.data.input as LaunchInput);
}
