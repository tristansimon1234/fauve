import "server-only";
import {
  asksCreation,
  CHAT_MODEL,
  HOUSE_PICK_AVOID,
  OWN_LOOK_WORDS,
  HOUSE_PICK_PROMPT,
  HOUSE_SOURCE,
  energyCeiling,
  firstReelCeiling,
  housePickInput,
  housePickSchema,
  houseRoom,
  readHouseNext,
  readHousePick,
  houseModel,
  ownRequestWords,
  withinEnergy,
  shownPlan,
  skillLengths,
  type HousePickFile,
  type HousePickTaste,
  type HouseRoom,
} from "@fauve/agent";
import { outputFormat, readAnswer } from "@fauve/agent/answer";
import { MONTAGE_SKILLS } from "@fauve/agent/skills";
import { env } from "@/lib/env";
import { houseInspiration } from "@/lib/house-models";
import { skillGate } from "@/lib/skill-reviews";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isFirstReel } from "@/lib/onboarding";
import { anthropic, logClaudeCost } from "./run";

/** The files each model coded as a montage skill wants at least: Edith picks one only when her files fill it. */
const SKILL_LEAST: Record<string, number> = Object.fromEntries(Object.values(MONTAGE_SKILLS).map((s) => [s.key, s.files[0]]));
/** Each coded model's room for words (its text slots, its ending card): the model picked holds the plan Edith showed her. */
const SKILL_ROOM: Record<string, HouseRoom> = Object.fromEntries(Object.values(MONTAGE_SKILLS).map((s) => [s.key, houseRoom(s)]));

// Edith's art direction by default (packages/agent/src/house-pick.ts): a new Reel with no model, no Reel to copy and no
// form of her own is made in one of Edith's models, picked here once from her files, her request and her trade, and
// kept on the post (inspiration_id, and edith_pick: the one Edith picked, dressed in her charter). Never blocks the
// montage: unread, the Reel is made as before.

/**
 * The model the Reel is made in: the one she chose, the one Edith picked before ("kept"), or one picked now with the
 * picker's next best (`next`, tried once if the filler refuses the first: houseFallback); null for none.
 */
export async function ensureEdithModel(input: {
  studioId: string;
  postId: string;
  mediaIds?: string[];
  brief?: string;
  creative?: boolean;
  /** The length she fixed (her contract), in seconds: only a model that lasts that long is picked. */
  seconds?: number | null;
}): Promise<{ key: string; next?: string } | null> {
  const db = supabaseAdmin();
  const { data: post } = await db
    .from("posts")
    .select("kind, template, inspiration_id, edith_pick, media_ids, voice_over, voice_media_id")
    .eq("id", input.postId)
    .eq("studio_id", input.studioId)
    .maybeSingle();
  if (!post || (post.kind !== "reel" && post.kind !== "post")) return null;
  // She asks Edith to be creative (« sois créatif », « surprends-moi », « libre »): created freely with every tool, never
  // in a model (Tristan's « sois creatif ! sur le marais a paris » was made on « Mots aux quatre coins »); a model Edith
  // had picked for an earlier launch of this Reel is let go.
  // (Or a Reel already made that she wants redone as a new creation, as Edith read her: `creative`.)
  if (input.creative || asksCreation(ownRequestWords(input.brief))) {
    if (post.inspiration_id && post.inspiration_id === post.edith_pick) {
      const { error } = await db.from("posts").update({ inspiration_id: null, edith_pick: null }).eq("id", input.postId).eq("studio_id", input.studioId);
      if (error) console.warn("house pick: Edith's earlier pick not let go", input.postId, error.message);
    }
    console.log("house pick: she asks for creation, no model", input.postId);
    return null;
  }
  // Already picked (a design that went on after recording a voice): kept, when it lasts as long as she asked; else let go
  // and picked again among those that do (« Visite d'Indar », 18 November: « Cadre dans le cadre » lasts 9 s, she kept her
  // 15 s, and the Reel was made with no model at all).
  if (post.inspiration_id && post.inspiration_id === post.edith_pick) {
    if (await lastsLongEnough(post.inspiration_id as string, input.seconds)) return { key: "kept" };
    const { error } = await db.from("posts").update({ inspiration_id: null, edith_pick: null }).eq("id", input.postId).eq("studio_id", input.studioId);
    if (error) return { key: "kept" };
    console.log("house pick: Edith's earlier pick too short for her length, picked again", input.postId, input.seconds);
  }
  // Hers: a Reel to copy, a model she chose, a form she asked for (the collage).
  if (post.inspiration_id || (post.template && post.template !== "libre")) return null;
  const mediaIds = (input.mediaIds?.length ? input.mediaIds : ((post.media_ids as string[] | null) ?? [])).slice(0, 20);
  if (!mediaIds.length) return null;
  // A voice over the Reel (hers, or one she asked Edith for): a model with room for its subtitles.
  const voice = Boolean(post.voice_media_id) || (post.voice_over as { mode?: string } | null)?.mode === "on";
  const first = await isFirstReel(input.studioId, input.postId).catch(() => false);
  // The model her validated plan was written in (« modèle d'abord »), when it still plays; else picked now.
  const promised = await planModel(input.studioId, input.brief, input.seconds);
  const picked = promised ? { key: promised } : await pickHouseModel({ studioId: input.studioId, postId: input.postId, mediaIds, brief: input.brief, seconds: input.seconds, voice, first });
  if (!picked) return null;
  const house = await houseInspiration(input.studioId, picked.key);
  if (!house) return null;
  const { error } = await db.from("posts").update({ inspiration_id: house.id, edith_pick: house.id }).eq("id", input.postId).eq("studio_id", input.studioId).is("inspiration_id", null);
  if (error) throw new Error(error.message);
  console.log("house pick", input.postId, picked.key, promised ? "(her plan's)" : "");
  return { key: picked.key, ...(picked.next ? { next: picked.next } : {}) };
}

/** No post yet (her plan, before it): the queries that leave this post out leave none out. */
const NO_POST = "00000000-0000-0000-0000-000000000000";

/**
 * One of Edith's models for her files and her request, picked by the art director (HOUSE_PICK_PROMPT), with its next best,
 * or null (made freely). Run before her plan is written (reply_with, « modèle d'abord ») and at the montage when no plan
 * picked one. Her first Reel may go past a calm ceiling to one strong graphic idea (firstReelCeiling).
 */
export async function pickHouseModel(input: {
  studioId: string;
  postId?: string;
  mediaIds: string[];
  brief?: string;
  seconds?: number | null;
  voice?: boolean;
  first?: boolean;
}): Promise<{ key: string; next?: string; why?: string } | null> {
  // The director of every new Reel starts from her images, never from one of Edith's models (reel-director.ts).
  if (env("REEL_DIRECTOR")) return null;
  const db = supabaseAdmin();
  const postId = input.postId ?? NO_POST;
  const [files, avoid, studio, taste, gate] = await Promise.all([
    pickFiles(input.mediaIds.slice(0, 20)),
    recentHouseKeys(input.studioId, postId),
    db.from("studios").select("business_type").eq("id", input.studioId).maybeSingle(),
    tasteOf(input.studioId, postId).catch(() => undefined),
    skillGate(input.studioId),
  ]);
  if (!files.length) return null;
  // Only a model whose skill this business plays (added to the library): the model Edith picks is the one that plays,
  // never one the editor and the motion designer would redraw by hand.
  // Never a model that does more than her plan and her charter allow (« rythme calme », « jamais de glitch »): energyCeiling.
  const ceiling = firstReelCeiling(energyCeiling({ request: input.brief ?? "", plan: shownPlan(input.brief), direction: taste?.direction }), Boolean(input.first));
  // Never a model shorter than the length she fixed (a model is stretched a little, never past its longest: skillTooShort).
  const playable = Object.values(MONTAGE_SKILLS)
    .filter((s) => gate(s) && withinEnergy(s.key, ceiling) && holds(s, input.seconds))
    .map((s) => s.key);
  if (!playable.length) return null;
  const only = (key: string | null) => (key && playable.includes(key) ? key : null);
  try {
    const response = await anthropic().beta.messages.parse({
      model: CHAT_MODEL,
      max_tokens: 1500,
      output_config: { effort: "low", format: outputFormat(housePickSchema) },
      system: HOUSE_PICK_PROMPT,
      messages: [
        {
          role: "user",
          content: housePickInput({
            request: input.brief ?? "",
            business: (studio.data?.business_type as string | null) ?? null,
            files,
            voice: Boolean(input.voice),
            avoid,
            least: SKILL_LEAST,
            taste,
            // The plan Edith showed her and she said yes to: the model picked holds it (its words in its text slots).
            plan: shownPlan(input.brief),
            room: SKILL_ROOM,
            only: playable,
          }),
        },
      ],
    });
    await logClaudeCost(input.studioId, response.usage, "house_pick", CHAT_MODEL);
    const answer = response.parsed_output ? readAnswer(housePickSchema, response.parsed_output) : null;
    const key = only(readHousePick(answer, files.length, avoid, SKILL_LEAST));
    if (!key) return null;
    const next = only(readHouseNext(answer, files.length, avoid, SKILL_LEAST));
    console.log("house pick:", key, next ? `(next: ${next})` : "", ceiling ? `(at most ${ceiling})` : "", response.parsed_output?.why);
    return { key, ...(next ? { next } : {}), ...(response.parsed_output?.why ? { why: response.parsed_output.why } : {}) };
  } catch (error) {
    console.warn("house model not picked, the Reel is made freely", input.postId, error);
    return null;
  }
}

/**
 * The model her validated plan was written in: the latest plan Edith showed this studio with its model (payload.house),
 * when it is the plan of this launch (its title in her brief) and still plays here (this studio's library, her length).
 */
async function planModel(studioId: string, brief: string | undefined, seconds: number | null | undefined): Promise<string | null> {
  const shown = shownPlan(brief);
  if (!shown) return null;
  const { data } = await supabaseAdmin()
    .from("whatsapp_messages")
    .select("body, payload")
    .eq("studio_id", studioId)
    .eq("direction", "outbound")
    .not("payload->>house", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const key = (data?.payload as { house?: unknown } | null)?.house;
  const title = String(data?.body ?? "").split("\n")[0]?.trim();
  if (typeof key !== "string" || !title || !shown.includes(title)) return null;
  const skill = (await skillGate(studioId))(MONTAGE_SKILLS[key]);
  return skill && holds(skill, seconds) ? key : null;
}

/** A model's skill lasts the length she fixed (one second over its longest, as skillTooShort reads it); any without one. */
function holds(skill: (typeof MONTAGE_SKILLS)[string], seconds: number | null | undefined): boolean {
  return !seconds || seconds <= skillLengths(skill).max + 1;
}

/** The model Edith picked before (an inspiration of hers) lasts the length she fixed. */
async function lastsLongEnough(inspirationId: string, seconds: number | null | undefined): Promise<boolean> {
  if (!seconds) return true;
  const { data } = await supabaseAdmin().from("inspirations").select("source, external_id").eq("id", inspirationId).maybeSingle();
  const skill = data?.source === HOUSE_SOURCE ? MONTAGE_SKILLS[data.external_id as string] : undefined;
  return !skill || holds(skill, seconds);
}

/**
 * The model Edith picked, refused by its filler (houseFallback): another of hers in its place (the picker's next best),
 * or none (`key` null), the Reel then made freely, never on a model redrawn by hand. Only a model Edith picked is changed
 * (inspiration_id still her pick). True when the post was changed.
 */
export async function replaceEdithModel(studioId: string, postId: string, key: string | null): Promise<boolean> {
  const db = supabaseAdmin();
  const { data: post } = await db.from("posts").select("inspiration_id, edith_pick").eq("id", postId).eq("studio_id", studioId).maybeSingle();
  if (!post?.inspiration_id || post.inspiration_id !== post.edith_pick) return false;
  const house = key ? await houseInspiration(studioId, key) : null;
  if (key && !house) return false;
  const id = house?.id ?? null;
  const { error } = await db.from("posts").update({ inspiration_id: id, edith_pick: id }).eq("id", postId).eq("studio_id", studioId).eq("inspiration_id", post.inspiration_id as string);
  if (error) {
    console.warn("house pick: the model not replaced", postId, key, error.message);
    return false;
  }
  return true;
}

/** Her files as the picker reads them: a video's summary, length and speech, a photo's reading (and their shape, for the ideas door). */
export async function pickFiles(mediaIds: string[]): Promise<HousePickFile[]> {
  const db = supabaseAdmin();
  const [{ data: assets }, { data: analyses }] = await Promise.all([
    db.from("media_assets").select("id, kind, duration, regions, width, height").in("id", mediaIds),
    db.from("clip_analyses").select("media_id, analysis").in("media_id", mediaIds).order("created_at", { ascending: false }),
  ]);
  const read = new Map<string, Record<string, unknown>>();
  for (const a of analyses ?? []) if (!read.has(a.media_id as string)) read.set(a.media_id as string, (a.analysis ?? {}) as Record<string, unknown>);
  return mediaIds.flatMap((id): HousePickFile[] => {
    const asset = (assets ?? []).find((a) => a.id === id);
    if (!asset) return [];
    const aspect = typeof asset.width === "number" && typeof asset.height === "number" && asset.height > 0 ? { aspect: asset.width / asset.height } : {};
    if (asset.kind === "image") {
      const notes = (asset.regions as { detection?: { notes?: string } } | null)?.detection?.notes ?? "";
      return [{ kind: "photo", shows: notes || "une photo", ...aspect }];
    }
    if (asset.kind !== "video") return [];
    const a = read.get(id) ?? {};
    const shows = [a.summary, a.setting].filter((x): x is string => typeof x === "string" && x.trim().length > 0).join(" ; ");
    const transcript = typeof a.transcript === "string" ? a.transcript.trim() : "";
    const seconds = typeof a.duration === "number" ? a.duration : typeof asset.duration === "number" ? asset.duration : undefined;
    return [{ kind: "video", ...(seconds ? { seconds } : {}), shows: shows || "une vidéo", ...(transcript.length > 20 ? { speaks: true } : {}), ...aspect }];
  });
}

/** A look's name and hook as its reading wrote them (a Reel she sent to copy, one she kept as a model). */
function lookLine(style: unknown): string | null {
  const look = (style as { look?: { name?: unknown; hook?: { what?: unknown } } } | null)?.look;
  const name = typeof look?.name === "string" ? look.name.trim() : "";
  const hook = typeof look?.hook?.what === "string" ? look.hook.what.trim() : "";
  return name || hook ? [name, hook].filter(Boolean).join(" : ") : null;
}

/**
 * Her taste for the picker (Tristan: « attention, le user a aussi un mood board »): her moodboard's reading and her art
 * direction (« Ton style »), the Reels she sent to copy and those she kept as models (their looks, read once), the
 * models of the Reels she published. A few rows read in one go; never blocks the pick.
 */
async function tasteOf(studioId: string, postId: string): Promise<HousePickTaste | undefined> {
  const db = supabaseAdmin();
  const [brand, sent, kept, published] = await Promise.all([
    db.from("brand_profiles").select("profile").eq("studio_id", studioId).order("version", { ascending: false }).limit(1).maybeSingle(),
    db.from("inspirations").select("style").eq("studio_id", studioId).in("source", ["link", "chat", "web_upload"]).not("style", "is", null).order("created_at", { ascending: false }).limit(3),
    db.from("inspirations").select("style").eq("studio_id", studioId).eq("source", "model").not("style", "is", null).order("created_at", { ascending: false }).limit(3),
    db.from("posts").select("inspiration_id").eq("studio_id", studioId).eq("status", "published").neq("id", postId).not("inspiration_id", "is", null).order("created_at", { ascending: false }).limit(8),
  ]);
  const profile = (brand.data?.profile ?? {}) as { art_direction?: unknown; moodboard?: { reading?: unknown } };
  const ids = [...new Set((published.data ?? []).map((p) => p.inspiration_id as string))];
  const houses = ids.length ? ((await db.from("inspirations").select("external_id").in("id", ids).eq("source", HOUSE_SOURCE)).data ?? []) : [];
  return {
    moodboard: typeof profile.moodboard?.reading === "string" ? profile.moodboard.reading : undefined,
    direction: typeof profile.art_direction === "string" ? profile.art_direction : undefined,
    copied: (sent.data ?? []).map((r) => lookLine(r.style)).filter((l): l is string => Boolean(l)),
    kept: (kept.data ?? []).map((r) => lookLine(r.style)).filter((l): l is string => Boolean(l)),
    published: houses.map((h) => houseModel(h.external_id as string)?.name).filter((n): n is string => Boolean(n)),
  };
}

/** The models of her last Reels (the latest first), not to pick again. */
export async function recentHouseKeys(studioId: string, postId: string): Promise<string[]> {
  const db = supabaseAdmin();
  const { data: posts } = await db
    .from("posts")
    .select("inspiration_id")
    .eq("studio_id", studioId)
    .neq("id", postId)
    .not("inspiration_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(12);
  const ids = [...new Set((posts ?? []).map((p) => p.inspiration_id as string))];
  if (!ids.length) return [];
  const { data: rows } = await db.from("inspirations").select("id, external_id").in("id", ids).eq("source", HOUSE_SOURCE);
  const key = new Map((rows ?? []).map((r) => [r.id as string, r.external_id as string]));
  return [...new Set((posts ?? []).map((p) => key.get(p.inspiration_id as string)).filter((k): k is string => Boolean(k)))].slice(0, HOUSE_PICK_AVOID);
}

/**
 * A Reel she copies is faithful to its model (Tristan: « la DA s'applique s'il demande »): her charter dresses it only
 * when her request asks for it (« avec mes couleurs », « à ma charte »), read once when a new montage starts.
 */
/**
 * Her own words in a launch's brief (her messages of the exchange, « Elle : … »), else the whole brief when no exchange
 * was kept: Edith's replies, her plan or her brief (« aux couleurs de chez … ») never ask for her look in her place.
 */
export function herWords(brief: string): string {
  const said = [...brief.matchAll(/(?:^|\n)Elle : ([\s\S]*?)(?=\nEdith : |\nElle : |\n\[|\n\n|$)/g)].map((m) => m[1]!.trim());
  return said.length ? said.join("\n") : brief;
}

export async function ensureCopyCharter(input: { studioId: string; postId: string; brief?: string }): Promise<void> {
  const db = supabaseAdmin();
  const { data: post } = await db.from("posts").select("inspiration_id, edith_pick, copy_charter").eq("id", input.postId).eq("studio_id", input.studioId).maybeSingle();
  if (!post?.inspiration_id || post.inspiration_id === post.edith_pick) return;
  // An idea she chose among ours (« Regarde nos idées », idea_offers): one of Edith's models, always in her charter.
  const idea = await db.from("idea_offers").select("id").eq("studio_id", input.studioId).eq("post_id", input.postId).not("chosen", "is", null).limit(1).maybeSingle();
  const asked = Boolean(idea.data) || OWN_LOOK_WORDS.test(herWords(input.brief ?? ""));
  if (asked !== post.copy_charter) await db.from("posts").update({ copy_charter: asked }).eq("id", input.postId).eq("studio_id", input.studioId);
}
