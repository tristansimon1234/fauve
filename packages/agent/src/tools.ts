import { z } from "zod";
import { EDITH_FEEDBACK_KINDS } from "./feedback.ts";
import { APP_GUIDE_TOPICS, type AppGuideTopic } from "./app-guide.ts";
import { RESTYLES } from "./restyle.ts";
import {
  brandProfileSchema,
  motionTemplateSchema,
  platformSchema,
  postKindSchema,
  postCoverSchema,
  postStatusSchema,
  montagePlanSchema,
  reactionSchema,
  replyExtrasSchema,
} from "./schemas.ts";
import { MAX_MONTAGE_FILES } from "./creation.ts";
import { proposalSchema } from "./post-ideas.ts";
import { effortSchema } from "./effort.ts";
import { brandSignatureSchema } from "./signature.ts";
import { ONBOARDING_STEPS } from "./onboarding.ts";
import { slideTextSchema } from "./slides.ts";
import { textLookSchema } from "./text-look.ts";
import { FILM_KINDS, ON_SCREEN } from "./shooting.ts";

/** Changes to a text look: only the fields given change; null removes a fill, an outline or an emphasis style. */
const lookPatchSchema = textLookSchema.partial().extend({
  fill: textLookSchema.shape.fill.unwrap().nullable().optional(),
  stroke: textLookSchema.shape.stroke.unwrap().nullable().optional(),
  emphasis: textLookSchema.shape.emphasis.unwrap().nullable().optional(),
});

// Tool contracts shared by every runtime (webhook, web chat, jobs).
// Implementations live next to the database code in apps/web.

const isoDateTime = z.string().describe("Date et heure ISO 8601 avec fuseau, ex. 2026-10-15T18:00:00+02:00");

/** Photos and videos of a post that is not a montage (media_id of the received files), in order. */
const postMediaIds = z
  .array(z.string().uuid())
  .max(10)
  .optional()
  .describe("Photos ou vidéos reçues (media_id) : 1 pour un post photo, 2 à 10 dans l'ordre pour un carrousel, 1 pour une story sans montage");

export const toolSpecs = {
  app_guide: {
    description:
      "Le mode d'emploi de l'application, par sujet : où se trouve chaque chose et comment faire (menus, boutons, étapes), les crédits et les offres. À lire avant de répondre à toute question sur l'app (« où je vois… », « comment je change… », « c'est combien… », « tu peux faire… ? »).",
    input: z.object({ topic: z.enum(APP_GUIDE_TOPICS as [AppGuideTopic, ...AppGuideTopic[]]) }),
  },
  get_studio_context: {
    description:
      "Lit le contexte du studio : nom, étape d'onboarding, rythme, plateformes, comptes connectés, profil de style. À appeler au début d'une conversation si tu ne l'as pas déjà.",
    input: z.object({}),
  },
  update_onboarding: {
    description:
      "Enregistre une information d'onboarding (nom et activité du commerce, prénom de la gérante, site web, lien de réservation, son @ Instagram et TikTok, rythme de publication, plateformes) et fait avancer l'étape.",
    input: z.object({
      studio_name: z.string().min(1).max(80).optional(),
      business_type: z.string().min(2).max(80).optional().describe("Activité, en quelques mots : « studio de Pilates », « salon de coiffure », « restaurant italien »…"),
      first_name: z.string().min(1).max(40).optional(),
      posts_per_week: z.number().int().min(0).max(21).optional(),
      stories_per_week: z.number().int().min(0).max(50).optional(),
      platforms: z.array(platformSchema).min(1).optional(),
      website_url: z.url().optional().describe("Site web du studio"),
      booking_url: z.url().optional().describe("Lien de réservation ou de prise de rendez-vous (bsport, Planity, TheFork, Momoyoga…), utilisé dans la bio et les stories"),
      instagram_handle: z.string().min(1).max(120).optional().describe("Son @ Instagram (« @lune.pilates » ou le lien de son profil) : ses abonnés et les vues de ses Reels se suivent sans connecter son compte"),
      tiktok_handle: z.string().min(1).max(120).optional().describe("Son @ TikTok, de même"),
      step: z.enum(ONBOARDING_STEPS).optional().describe("L'étape d'onboarding où elle en est maintenant (avance-la dès qu'une étape est faite)"),
    }),
  },
  read_website: {
    description:
      "Lit une page web publique (le site du studio, ou une page précise comme les tarifs) : titre, description, texte, liens Instagram / TikTok, lien de réservation, pages du site, logo, couleurs dominantes et polices. Lit aussi son profil Instagram (instagram.com/son_nom ou @son_nom) : nom, bio, activité, lien de sa bio, ses dernières légendes, et pendant l'onboarding ses photos pour son style. À utiliser dès que la gérante donne son site ou son Instagram, pour pré-remplir l'onboarding et le profil de style au lieu de reposer des questions. Un nouveau site (une autre adresse que le sien) est aussi relu pour son style après ta réponse : photos, couleurs, polices, direction artistique ; refresh : true quand elle dit que son site a changé ou a été refait à la même adresse.",
    input: z.object({
      url: z.string().min(2).max(500).describe("Adresse de la page, avec ou sans https://, ou son profil Instagram (lien ou @son_nom)"),
      refresh: z.boolean().optional().describe("true quand elle dit que son site a changé ou a été refait : son style est relu même à la même adresse"),
    }),
  },
  get_connect_link: {
    description:
      "Donne à la gérante la page où elle connecte son compte Instagram professionnel et, si elle veut, son TikTok. À proposer quand un compte n'est pas connecté. Sur WhatsApp, un bouton « Relier mes comptes » s'affiche sous ton message : n'écris aucun lien ; dans l'application, il renvoie le lien à écrire.",
    input: z.object({}),
  },
  get_page_link: {
    description:
      "Sur WhatsApp, son canal principal sur téléphone, ce qui demande un écran passe par une page faite pour son téléphone, derrière un bouton sous ton message (n'écris jamais de lien) : voix, la voix de ses Reels (écouter les voix et en choisir une, quand mettre une voix off, cloner sa propre voix en lisant un petit texte) : dès qu'elle veut changer de voix, entendre les voix ou mettre sa propre voix ; abonnement, les offres et le paiement (s'abonner, « 1 Reel de plus », passer à l'offre au-dessus) : dès qu'il faut s'abonner ou reprendre des crédits ; factures, ses factures en PDF (abonnement et packs) et « Gérer mon abonnement » (sa carte, son offre, l'arrêter) : dès qu'elle demande une facture, un reçu, ou de changer sa carte ou d'arrêter ; idees, des idées de forme pour son nouveau Reel, choisies pour son métier et ses fichiers (media_ids : ceux de ce Reel) : quand elle touche « Regarde nos idées ». Dans l'application, il renvoie où aller.",
    input: z.object({ page: z.enum(["voix", "abonnement", "factures", "idees"]), media_ids: z.array(z.uuid()).max(20).optional() }),
  },
  get_post_link: {
    description:
      "Donne à la gérante la page mobile d'une publication : elle y regarde la vidéo, lit la légende, valide, ou déplace et corrige un texte du doigt. Quand elle veut revoir ou modifier une publication (« renvoie-moi le lien », « je veux voir le rendu »). Sur WhatsApp, un bouton « Voir la publication » s'affiche sous ton message ; dans l'application, sa carte. N'écris jamais de lien.",
    input: z.object({ post_id: z.string().uuid() }),
  },
  remember: {
    description:
      "Garde dans ta mémoire du commerce (valable dans toutes les conversations et lue par tous ceux qui écrivent ses posts) des infos durables : activité précise, offre, prestations, prix, horaires, adresse, équipe, public, temps forts, goûts de la gérante pour ses posts. Une phrase précise par info. Jamais une demande pour une seule publication (son idée, sa fin, sa démo, son texte) : elle va dans le brief de cette publication, sinon elle reviendrait dans toutes les autres. avoid : ce qu'elle ne veut pas voir ou entendre dans ses posts (une phrase, un mot, un ton, un genre d'image). remove : les numéros d'infos de la Mémoire du contexte devenues fausses ou qu'elle veut oublier.",
    input: z.object({
      add: z.array(z.string().min(3).max(240)).max(8).optional(),
      avoid: z.array(z.string().min(3).max(240)).max(4).optional(),
      remove: z.array(z.number().int().min(1)).max(10).optional(),
    }),
  },
  suggest_dates: {
    description:
      "Les prochains jours libres pour publier (sans publication déjà prévue), à l'heure habituelle du commerce. Pour proposer une date en boutons quand elle crée une publication sans en donner.",
    input: z.object({ count: z.number().int().min(1).max(6).default(3) }),
  },
  film_guide: {
    description:
      "Comment filmer une idée au téléphone, dès que tu lui proposes quelque chose à filmer ou qu'elle demande comment : 3 plans (le 1er est l'accroche, ce que montre la 1re seconde), leur durée, où se mettre, la lumière et le téléphone, dans les mots de son métier, selon qui accepte d'apparaître et ce que ses dernières vidéos ont montré. « court » va avec l'idée ; « points » seulement quand elle demande comment. Gratuit.",
    input: z.object({
      genre: z
        .enum(FILM_KINDS)
        .describe("geste : un geste de son métier, de près ; resultat : le résultat fini (un plat, une coupe, un produit) ; avant_apres ; lieu : son lieu à l'ouverture ; conseil : un conseil dit à la caméra (ou en voix sur ses mains) ; coulisses : avant d'ouvrir ; moment : son lieu en pleine activité"),
      qui: z.enum(ON_SCREEN).optional().describe("Qui accepte d'apparaître, d'après sa Mémoire : elle, equipe, ou personne (les mains et le résultat) ; rien dans sa Mémoire : laisse vide"),
      sujet: z.string().max(60).optional().describe("De quoi il s'agit, dans ses mots (« le balayage », « la tarte du jour »)"),
    }),
  },
  list_inspirations: {
    description:
      "Les inspirations de la gérante : des Reels qu'elle aime, partagés sur Instagram ou ajoutés dans l'app, avec ce qu'on peut en reprendre (accroche, rythme, textes). Source « model » : un de ses Reels qu'elle a gardé comme modèle (« Garder comme modèle ») : quand elle veut un Reel « comme celui de … », passe son inspiration_id à montage. À regarder avant de proposer un nouveau Reel, pour lui demander s'il doit suivre l'une d'elles.",
    input: z.object({}),
  },
  find_sound: {
    description:
      "Trouve un son sur lequel caler son Reel (« sur la musique de Bad Bunny », « un son tendance ») : sans mots, tes sons préférés du moment (ceux de l'équipe, puis les chansons des meilleurs comptes d'edits, tendance d'abord) ; avec ses mots (un titre, un artiste), ceux d'Instagram. Chacun avec son_lien, un Reel qui l'utilise : propose-lui-en un à trois (reply_with options : leur bouton ; sur WhatsApp, l'artiste s'affiche dessous), puis passe le son_lien choisi à montage ; une fois choisi, ecouter avec son son_lien met sous ton message un bouton « Écouter le son » qui ouvre ce Reel dans Instagram. Le son n'entre jamais dans la vidéo : elle sort sans musique, coupée sur ses temps, et elle l'ajoute dans Instagram en la publiant.",
    input: z.object({
      mots: z.string().min(2).max(80).optional().describe("Un titre ou un artiste ; vide : les sons du moment"),
      ecouter: z.string().url().startsWith("https://www.instagram.com/").max(300).optional().describe("Le son_lien du son qu'elle a choisi : un bouton « Écouter le son » sous ton message (WhatsApp)"),
    }),
  },
  steal_style: {
    description:
      "Recopie la DA d'un Reel qu'elle aime pour UN Reel à elle, le prochain (« fais comme ça », « je veux ce style », un lien de Reel, de TikTok ou de Short, ou une vidéo qu'elle t'envoie comme exemple) : rend son inspiration_id tout de suite, puis après ta réponse Edith le regarde (une à deux minutes), en mesure le rythme, lit sa forme, ses textes, sa lumière, son mouvement et sa musique ; une fois lu, tu reçois un tour avec sa lecture pour écrire ton plan (ou demander ses fichiers). Le Reel qui le recopie : montage avec cet inspiration_id (le monteur attend la lecture) ; ses Reels suivants restent sur sa charte. Jamais ses images, ses mots ni sa musique : ses images restent les siennes, et ses couleurs et ses polices aussi, sauf quand celles du Reel recopié font son style. Un carrousel : demande une capture de la photo qui lui plaît, puis copy_text_style sur la publication.",
    input: z.object({
      link: z.string().url().max(500).optional().describe("Le lien du Reel, du TikTok ou du Short, tel qu'elle l'a envoyé"),
      media_id: z.string().uuid().optional().describe("Une vidéo qu'elle a envoyée comme exemple, le Reel d'un autre compte : elle sort de sa médiathèque une fois regardée, jamais un de ses plans"),
      inspiration_id: z.string().uuid().optional().describe("Une de ses inspirations (list_inspirations)"),
    }),
  },
  list_media: {
    description:
      "La médiathèque du studio : les photos et vidéos déjà reçues (WhatsApp, app, médiathèque), les plus récentes d'abord, avec leur media_id, leur date, leur format et ce qu'on y voit quand c'est connu. À regarder dès que la gérante parle de photos ou de vidéos déjà envoyées (« celles de ce matin », « regarde dans la médiathèque », « les 4 photos que j'ai prises ») : ne lui demande jamais de les renvoyer. « Ma librairie », « ma bibliothèque », « ma galerie », « mes photos » : c'est sa médiathèque. Choisis toi-même d'après ce qu'on voit sur chacune (contenu), sans lui demander l'heure d'envoi. Avant de lui demander de filmer pour un Reel, regarde sa banque de plans (bank: true). Ce qu'elle envoie est utilisable : n'écarte jamais un fichier (un visage, un client, un son, une image de travers) et ne lui fais jamais la leçon sur le droit à l'image.",
    input: z.object({
      kind: z.enum(["image", "video", "all"]).default("all").describe("image pour les photos, video pour les vidéos"),
      days: z.number().int().min(1).max(90).default(14).describe("Jusqu'à combien de jours en arrière"),
      limit: z.number().int().min(1).max(30).default(20),
      bank: z
        .boolean()
        .default(false)
        .describe("true : seulement sa banque de plans (ses bonnes vidéos gardées jusqu'à 6 mois, nettes et vivantes), sans limite de date"),
    }),
  },
  get_calendar: {
    description: "Liste les publications du studio entre deux dates, avec leur statut.",
    input: z.object({ from: isoDateTime, to: isoDateTime }),
  },
  create_post: {
    description: "Ajoute une publication au calendrier (statut « planned »).",
    input: z.object({
      kind: postKindSchema,
      title: z.string().min(1).max(120).describe("Titre court affiché dans le calendrier"),
      scheduled_at: isoDateTime,
      platforms: z.array(platformSchema).min(1).optional().describe("Par défaut Instagram, plus TikTok pour un Reel si TikTok est connecté"),
      theme: z.string().max(60).optional(),
      media_ids: postMediaIds,
    }),
  },
  update_post: {
    description:
      "Met à jour une publication : légende, hashtags, horaire, plateformes, statut, vignette. Les changements de statut suivent la machine à états (rien n'est programmé sans validation de la gérante).",
    input: z.object({
      post_id: z.string().uuid(),
      caption: z.string().max(2200).optional(),
      hashtags: z.array(z.string().regex(/^[^#\s]+$/)).max(5).optional().describe("Sans le #, 5 au plus (limite d'Instagram, hashtags de la légende compris)"),
      scheduled_at: isoDateTime.optional(),
      platforms: z.array(platformSchema).min(1).optional().describe("instagram, tiktok (vidéos seulement) ou les deux"),
      status: postStatusSchema.optional(),
      agent_note: z.string().max(600).optional().describe("Explication de tes choix, affichée dans la web app"),
      media_ids: postMediaIds,
      cover: postCoverSchema.nullable().optional().describe("Vignette d'un Reel (grille, Instagram) : { at: secondes } une image de la vidéo, ou { media_id } une photo ; null la laisse par défaut"),
      voice_media_id: z
        .string()
        .uuid()
        .nullable()
        .optional()
        .describe(
          "Reel : le media_id du message vocal de la gérante à poser sur le Reel (sa voix, sous-titres mot à mot, coupes sur ses phrases, musique baissée dessous ; sur un Reel où le même petit mot tombe sur chacun de ses produits (« Celui-là »), sa voix le mène, ses mots à l'écran quand elle les dit) ; ou, seulement quand elle demande la voix d'une de ses vidéos où elle parle (« prends ma voix de la vidéo »), le media_id de cette vidéo : sa voix en est tirée une fois et posée comme son vocal, la vidéo ne se voit pas dessous. Jamais la voix de quelqu'un d'autre sans qu'elle le demande. null retire sa voix. Prend effet au prochain montage ou à la prochaine correction (montage)",
        ),
      publish_by_hand: z.boolean().optional().describe("Reel : true = à l'heure prévue, elle reçoit la vidéo et la légende sur WhatsApp et publie elle-même dans Instagram (pour mettre la musique de son choix). Story : true = elle reçoit la story et son lien de réservation sur WhatsApp et la partage elle-même en story avec le sticker Lien (aucune appli ne peut poser de sticker). Je retrouve ensuite la publication sur son compte"),
    }),
  },
  analyze_clips: {
    description:
      "Regarde les vidéos reçues (analyse Gemini) : plans horodatés, sujet, énergie, potentiel d'accroche, qualité, visages, meilleurs passages, paroles. À appeler avant tout plan de montage, avec les media_id indiqués dans la conversation. Peut prendre jusqu'à une minute par vidéo.",
    input: z.object({ media_ids: z.array(z.string().uuid()).min(1).max(MAX_MONTAGE_FILES) }),
  },
  montage: {
    description:
      "Lance un montage ou une correction, tout de suite, dès qu'elle le demande en disant ce qu'elle imagine (ou avec une ref), ou qu'elle a répondu à ta question (pas de devis : les crédits sont débités à la livraison pour ce qui a vraiment été fait, et le message de livraison dit combien). Jamais pour changer seulement la musique d'un Reel monté : c'est set_music, avec sa demande dans wish (gratuit, une minute) ; ni sa police ou la couleur de ses textes : c'est style_texts (gratuit, le Reel gardé tel quel). Un nouveau Reel part sur son accord (« C'est parti », « vas-y », « ok ») : une modification de ton plan (« à la fin lien en bio ») te fait redire le plan avec, et une question encore ouverte (le son du modèle) se règle avant de lancer. En tâche de fond : ton monteur regarde les clips, choisit le rythme et la forme, écrit les textes, réutilise ou crée des scènes animées, puis la vidéo est rendue ; en Soigné et en Max, Edith la regarde et la fait corriger avant de l'envoyer (Rapide 5 à 20 min, Soigné 10 à 30, Max 15 à 40 ; le haut de la fourchette pour un Reel en motion design ou en écran partagé). Une vidéo sans media_ids est entièrement en motion design ; une correction (« plus calme », « plus rythmé », « en collage », « enlève le texte », « change la police ») part du montage précédent. Un simple ajout à un Reel monté (un écran de fin, un texte ou une photo sur une scène, une scène de plus) : add_to_reel, gratuit, sans rien refaire. « Refais-le depuis le début », « repars de zéro », « fais-le vraiment comme le modèle » : correction false, un nouveau montage qui recopie de nouveau le Reel modèle, avec tous ses fichiers. Si le solde ne suffit pas, rien ne part : la réponse le dit. Avant un nouveau Reel : la publication (create_post) et sa légende (update_post), puis montage avec tous les fichiers donnés pour lui (le monteur choisit les passages, jamais toi). Une fois lancé, dis en une phrase quand la vidéo arrive ; jamais « je lance ? ». Le soin : celui du studio (contexte), Rapide si elle est pressée, Max seulement si elle le demande. Où ça en est : montage_status ; un montage en cours repart tout seul, ne le relance jamais ; elle veut l'arrêter : stop_montage. Un montage arrêté ou qui n'a jamais livré de vidéo est un nouveau Reel : son feu vert d'abord, et seulement les fichiers donnés pour lui. Le style, l'inspiration et la musique d'un nouveau Reel sont à toi, sauf si elle en parle. Ce que le montage sait faire, sans rien promettre d'autre ni l'envoyer vers une autre appli : chaque Reel à son rythme, dans sa charte (qui cède quand sa demande ou un Reel recopié en veut une autre), un collage, du motion design sur mesure, des Reels tout en motion design ou de photos, des écrans partagés, des effets dessinés sur ce qui bouge dans sa vidéo, toute police Google, des sous-titres quand quelqu'un parle, une fin avec son nom et son logo, une musique composée pour lui. Pas encore : les sons tendance d'Instagram (« Je publie moi-même »), les stickers, la 3D. Après la livraison : une petite retouche de texte se fait sur sa page (get_post_link) ; une autre accroche : une correction comme une autre.",
    input: z.object({
      post_id: z.string().uuid(),
      media_ids: z
        .array(z.string().uuid())
        .max(MAX_MONTAGE_FILES)
        .optional()
        .describe("Clips et photos à monter (media_id), 20 au plus : ceux qu'elle a donnés ou choisis pour CE Reel, jamais d'office ses fichiers d'avant (sans fichier pour un nouveau Reel, demande-lui lesquels, ou propose ceux qui collent en les nommant). Aucun pour une vidéo 100 % motion design, dont un Reel recopié en pur motion design (sa ligne « Reel à recopier » le dit). Facultatif pour une correction."),
      brief: z.string().max(1500).optional().describe("Intention ou correction, avec tout ce qu'elle a fixé, dans ses mots : son texte exact entre « » (pour la voix ou l'écran, sans le réécrire ; seulement les mots qu'elle a écrits : quand elle n'en écrit que le début et décrit la suite, son début entre « » puis « et la voix continue : … » ; jamais un texte de ta main entre « », décris plutôt ce que la voix doit dire), la personne (« je »), la mise en page, la durée, la voix, la fin, l'invitation ou son absence. Pour une correction, redis aussi ce qu'elle avait fixé avant et qui tient toujours. Ex. « ouverture en motion design avec RENTRÉE en grand », « police Montserrat », « visages OK »"),
      correction: z
        .boolean()
        .default(false)
        .describe("true pour modifier le montage existant de cette publication ; false pour un nouveau montage, qui ne reprend rien de la version d'avant (« repars de zéro », « refais-le avec tout ça », d'autres fichiers)"),
      refaire: z
        .boolean()
        .optional()
        .describe("true quand elle veut ce Reel refait autrement plutôt que modifié (« sois créatif », « c'est plat, fais mieux ») : une création libre depuis ses fichiers, au prix d'un montage"),
      plan: montagePlanSchema
        .optional()
        .describe("Facultatif : ta piste pour ce Reel (durée, forme, scènes) ; le monteur la lit comme ta proposition, jamais comme un plan qu'elle a validé. Ce qu'elle a fixé elle-même va dans brief, dans ses mots ; sinon le monteur décide"),
      inspiration_id: z
        .string()
        .uuid()
        .optional()
        .describe("Le Reel qu'elle t'a envoyé à recopier pour celui-ci (steal_style, ou la ligne « Reel à recopier » du contexte), ou l'inspiration qu'elle a choisie (list_inspirations) : le monteur le suit en priorité. Inutile si elle l'a déjà choisie en créant la publication."),
      anciens_fichiers: z
        .boolean()
        .optional()
        .describe("true seulement quand elle t'a dit de prendre des fichiers envoyés avant ce Reel (et lesquels) : sinon un nouveau Reel ne prend que ceux de cet échange"),
      remplacer_fichiers: z
        .boolean()
        .optional()
        .describe("Pour une correction avec media_ids : true seulement quand elle veut repartir de ces fichiers-là seuls, à ta lecture de sa demande ; sinon ils s'ajoutent à ceux du Reel, qui restent"),
      avec_ceux_la: z
        .boolean()
        .optional()
        .describe("true seulement quand elle t'a répondu de faire avec les fichiers qu'elle a donnés, après que montage t'a dit que ce Reel en prend plus (peu_de_fichiers) : tu coupes plusieurs passages dans ses vidéos"),
      duree: z.number().min(3).max(90).optional().describe("La durée qu'elle a demandée pour ce Reel, en secondes, quand elle en a dit une (« 30 s », « une minute ») ; sinon rien"),
      garde_la_duree: z
        .boolean()
        .optional()
        .describe("true seulement quand, prévenue que ce Reel ne va pas jusqu'à cette durée (trop_long), elle la garde : le monteur l'étire"),
      son_lien: z
        .string()
        .max(600)
        .optional()
        .describe("Le lien d'un Reel Instagram qui utilise le son (une chanson, un son tendance : son_lien de find_sound, ou le lien qu'elle t'a donné) sur lequel elle veut caler ce Reel : la vidéo sort sans musique, coupée sur ses temps, et elle l'ajoute en publiant, avec « Utiliser l'audio » sur ce Reel"),
      son: z
        .enum(["modele", "edith"])
        .optional()
        .describe("Pour un Reel qui en recopie un d'Instagram : modele (la vidéo sort sans musique, sur ses coupes, et elle ajoute le son dans Instagram avec « Utiliser l'audio » en la publiant elle-même), edith (ta musique). Seulement ce qu'elle a demandé : sans rien de sa part, laisse vide (son son est gardé d'office quand personne n'y parle)"),
      max_new_scenes: z.number().int().min(0).max(8).optional().describe("Nouvelles animations sur mesure permises (débitées au coût réel, seulement si elles sont créées). Par défaut : autant que d'animations dans le plan (au moins 2 pour le tout premier Reel) ; sans plan, 3 pour un Reel tout en motion design (sans media_ids), 1 pour un autre nouveau montage et 0 pour une correction. 0 si elle veut économiser (le monteur réutilise sa bibliothèque)."),
      effort: effortSchema
        .optional()
        .describe(
          "Niveau de soin : rapide (une version, sans relecture), soigne (Edith regarde la vidéo rendue et la fait corriger si besoin), max (deux versions, Edith garde la meilleure et la peaufine). Par défaut celui du studio (contexte). rapide si elle est pressée ou pour un essai ; max pour un post important (lancement, offre, temps fort) ou si elle le demande.",
        ),
    }),
  },
  montage_status: {
    description:
      "Où en sont les montages lancés ces 3 dernières heures (ou celui d'une publication) : en montage (le monteur écrit le plan), 2e version (Max), en rendu, en relecture (tu regardes la vidéo), en correction, ou livré, et depuis combien de minutes. Un montage prend 5 à 25 minutes selon son niveau et ce qu'il demande ; tant qu'il n'est pas « late », il tourne. « late » : il s'est arrêté.",
    input: z.object({ post_id: z.string().uuid().optional() }),
  },
  add_to_reel: {
    description:
      "Ajoute quelque chose à un Reel déjà monté sans rien refaire : tout ce qui y est reste tel quel, même une grande animation (gratuit, la vidéo se refait en une à deux minutes, puis elle est livrée). Un écran de fin (après sa dernière image, sur fond noir quand une animation occupe tout le Reel), un texte ou une de ses photos posés sur une scène ou sur tout le Reel (une photo détourée quand son sujet s'y prête), une scène de plus (une de ses photos ou vidéos, ou un écran de texte ; dans un Reel fait d'une seule animation, seulement après elle). Un voile sous ses textes quand on les lit mal (« voile », « overlay », « fond sombre », « on voit pas bien le texte ») : toute l'image du plan s'assombrit uniformément pendant ses mots, la typo, les tailles et le dessin du modèle gardés. Tout ce qu'elle demande d'ajouter en une fois part dans un seul appel (un écran de fin et un voile ensemble), tout de suite : une seule version lui arrive, jamais « après la livraison ». Pour changer l'histoire du Reel (couper, réordonner, changer le rythme ou l'ambiance), c'est montage (correction), avec ces ajouts dans son brief. Elle peut aussi le faire elle-même dans « Modifier ».",
    input: z.object({
      post_id: z.string().uuid(),
      voile: z.boolean().optional().describe("true : toute l'image assombrie, uniformément, pendant que ses textes s'affichent, sur un Reel qui dessine lui-même ses textes (sa typo gardée)"),
      ecran_de_fin: z
        .object({ titre: z.string().trim().min(1).max(90), sous_titre: z.string().trim().max(60).optional() })
        .optional()
        .describe("Ses mots, bien orthographiés ; remplace celui du Reel s'il en a un"),
      elements: z
        .array(
          z.object({
            texte: z.string().trim().min(1).max(90).optional().describe("Un texte (ou media_id pour une photo)"),
            media_id: z.string().uuid().optional().describe("Une de ses photos (list_media)"),
            detoure: z.boolean().optional().describe("false pour la photo entière ; par défaut son sujet détouré quand il s'y prête"),
            scene: z.number().int().min(1).optional().describe("La scène où le poser (1 = la première) ; sans, tout le Reel"),
            place: z.enum(["haut", "milieu", "bas", "haut_gauche", "haut_droite", "bas_gauche", "bas_droite"]).optional(),
            taille: z.enum(["petit", "moyen", "grand"]).optional(),
          }),
        )
        .max(4)
        .optional(),
      scene: z
        .object({
          media_id: z.string().uuid().optional().describe("Une de ses photos ou vidéos"),
          texte: z.string().trim().min(1).max(60).optional().describe("Un écran de texte, à la place d'une photo ou vidéo"),
          apres: z.number().int().min(0).optional().describe("Après quelle scène (0 = au début) ; sans, à la fin"),
          secondes: z.number().min(1).max(6).optional(),
        })
        .optional(),
    }),
  },
  stop_montage: {
    description:
      "Arrête les montages en cours d'une publication quand elle le demande (« annule », « arrête », « stop », « non attends ») : ils s'arrêtent à leur prochaine étape, rien n'est livré ni débité. Jamais de toi-même. Une nouvelle demande sur le même Reel n'en a pas besoin : le nouveau montage remplace l'ancien.",
    input: z.object({ post_id: z.string().uuid() }),
  },
  choose_version: {
    description:
      "Remet une version précédente du montage d'une publication (par ex. la gérante préfère la version d'avant une correction). Gratuit. Les versions sont numérotées dans l'ordre (la plus récente est la dernière).",
    input: z.object({ post_id: z.string().uuid(), version: z.number().int().min(1) }),
  },
  render: {
    description:
      "Refait seulement le rendu vidéo de la dernière version du plan (sans le modifier), puis l'envoie à la gérante. Normalement inutile : montage fait déjà tout.",
    input: z.object({ post_id: z.string().uuid() }),
  },
  design_carousel: {
    description:
      "Compose tout un carrousel, ou un post d'une seule image, comme un graphiste : avec ses photos (media_ids dans l'ordre ; ses sujets détourés quand la découpe est nette), sa charte et ses mots : une couverture qui arrête le pouce, une idée par diapositive, des diapositives de texte, des photos qui passent d'une diapositive à l'autre, un appel concret à la fin. Edith le compose, en fait un rendu d'essai, le relit et le corrige une fois (3 à 6 minutes), puis le lien part tout seul. 9 crédits, débités une fois livré. C'est la façon de faire un carrousel : dès qu'elle en demande un, ou pour ses photos sans demande précise (propose-le en une phrase) ; un nouveau carrousel part après son accord sur le plan (reply_with plan), comme un Reel, une correction tout de suite. Sur un carrousel déjà composé, une demande de changement (« la 3e plus aérée », « une diapo de plus », « change l'ordre », « plus de place aux photos ») est une correction : request dit le changement. fresh : un tout nouveau carrousel à la place. Changer seulement des mots : carousel_texts (gratuit).",
    input: z.object({
      post_id: z.string().uuid(),
      request: z
        .string()
        .min(1)
        .max(2000)
        .describe("Ce qu'elle veut dire et montrer, avec ses mots exacts quand elle en a donné (offre, prix, dates, adresse), et ce qu'elle a dit du style ; pour une correction, le changement demandé"),
      media_ids: z.array(z.string().uuid()).max(10).optional().describe("Ses photos, dans l'ordre ; par défaut celles de la publication"),
      example_media_ids: z
        .array(z.string().uuid())
        .max(4)
        .optional()
        .describe("Un carrousel qu'elle aime (« fais comme ça ») : ses captures, ou la vidéo où elle le fait défiler (enregistrement d'écran) ; Edith suit sa forme, sa typographie et son rythme, jamais ses mots ni ses images"),
      fresh: z.boolean().default(false).describe("true : un nouveau carrousel, pas une correction de celui qu'elle a"),
    }),
  },
  carousel_texts: {
    description:
      "Change des mots d'un carrousel composé (design_carousel), gratuit : slot par slot, avec leurs noms (read_post les montre diapositive par diapositive). La mise en page ne bouge pas ; le rendu part après ta réponse et le lien est envoyé tout seul. Un texte beaucoup plus long que l'ancien rétrécit : pour plus de place, une correction (design_carousel).",
    input: z.object({
      post_id: z.string().uuid(),
      texts: z.array(z.object({ slot: z.string().max(24), text: z.string().max(400) })).min(1).max(40),
    }),
  },
  effect_words: {
    description:
      "Change les mots écrits sur un Reel de l'atelier d'effets, gratuit : texte par texte, avec leurs id (read_post les montre dans mots_de_l_effet, avec leur place et leur longueur maximale). L'effet ne bouge pas : son propre script le redessine avec ces mots (2 à 5 min), puis la vidéo est livrée toute seule. Tout autre changement de l'effet : montage (une correction).",
    input: z.object({
      post_id: z.string().uuid(),
      words: z
        .array(z.object({ id: z.string().max(40), text: z.string().max(400) }))
        .min(1)
        .max(12),
    }),
  },
  write_on_photos: {
    description:
      "Écrit du texte par-dessus les photos d'un carrousel ou d'un post photo, à la charte du studio (mêmes polices et styles que les montages). Rendu en images en une minute environ, gratuit ; le lien vers le résultat est envoyé automatiquement à la gérante quand c'est prêt. Une entrée par photo, dans l'ordre des photos de la publication (texts vide = photo sans texte). Court et lisible : une accroche sur la 1re photo (hook), puis un message par photo (band ou caption), 6 textes au plus par photo. Une liste (checklist, planning, étapes, tarifs) est un seul texte avec items (titre + détail facultatif par élément). Pour refaire la mise en page d'un exemple copié (copy_text_style), reprends un texte par bloc avec son look_name. Remplace le texte déjà posé ; la gérante peut ensuite déplacer ou corriger chaque texte elle-même.",
    input: z.object({
      post_id: z.string().uuid(),
      template: motionTemplateSchema.optional().describe("Style des textes : doux (textes légers), dynamique (gros titres) ou chic (italique élégant) ; par défaut celui déjà choisi, sinon doux"),
      slides: z
        .array(
          z.object({
            texts: z
              .array(
                slideTextSchema.pick({ text: true, style: true, emphasis: true, items: true }).extend({
                  look_name: z
                    .string()
                    .max(40)
                    .optional()
                    .describe("Nom d'un style de texte enregistré du studio (text_looks) : il apporte police, couleurs, fond, puces d'une liste et place ; sinon le style du gabarit"),
                }),
              )
              .max(6),
            logo: z.enum(["top", "bottom"]).optional().describe("Poser le logo du studio sur cette photo"),
          }),
        )
        .min(1)
        .max(10),
    }),
  },
  retouch_photos: {
    description:
      "Retouche et/ou floute les photos d'un carrousel ou d'un post photo, gratuit. Edith regarde chaque photo (visages, plaques, écrans, lumière, horizon, sujet) : light = retouche légère et naturelle (lumière, contraste, couleurs, horizon redressé, recadrage qui garde le sujet) ; blur = les zones à flouter (face : visages, plate : plaques, screen : écrans, document : papiers). L'original n'est jamais modifié ; light false et blur vide retirent la retouche. Le rendu part après ta réponse et le lien est envoyé tout seul.",
    input: z.object({
      post_id: z.string().uuid(),
      photos: z.array(z.number().int().min(1).max(10)).max(10).optional().describe("Numéros des photos (à partir de 1) ; par défaut toutes"),
      light: z.boolean().default(true),
      blur: z.array(z.enum(["face", "plate", "screen", "document", "other"])).default([]),
      only_recognizable: z.boolean().default(false).describe("Ne flouter que les visages reconnaissables (pas les silhouettes de dos ou floues)"),
    }),
  },
  make_image: {
    description:
      "Images par IA, 1 crédit l'image (dis toujours le prix), faites après ta réponse et envoyées toutes seules ; une image d'ambiance n'est jamais présentée comme une photo de son lieu. improve : améliore une vraie photo (media_id) sans changer ce qu'elle montre : agrandir au format sans couper, fond plus net, plus lumineuse, retirer un objet (instruction). ambiance : 1 à 4 images d'ambiance génériques (fond, texture, détail, objet, nature morte) pour porter un texte quand elle n'a pas de photo ; jamais son lieu, ses produits, ses réalisations ni des personnes. La nouvelle image va dans sa médiathèque (l'original est gardé) ; avec post_id, elle remplace la photo améliorée ou s'ajoute aux photos.",
    input: z.object({
      mode: z.enum(["improve", "ambiance"]),
      media_id: z.uuid().optional().describe("improve : la photo à améliorer"),
      instruction: z.string().trim().min(3).max(400).describe("improve : ce qu'il faut changer ; ambiance : ce qu'on voit (sujet, matières, lumière)"),
      format: z.enum(["4:5", "1:1", "9:16"]).default("4:5").describe("4:5 carrousel ou post, 9:16 story ou Reel"),
      count: z.number().int().min(1).max(4).default(1).describe("ambiance : combien d'images"),
      post_id: z.uuid().optional(),
    }),
  },
  blur_video: {
    description:
      "Floute des zones sur toutes les vidéos du montage d'une publication (par défaut les visages), en les suivant dans le temps, gratuit. Pour les personnes filmées sans leur accord. what vide retire le flou. Refait le rendu après ta réponse (3 à 8 minutes) ; le lien est envoyé tout seul.",
    input: z.object({
      post_id: z.string().uuid(),
      what: z.array(z.enum(["face", "plate", "screen", "document", "other"])).default(["face"]),
    }),
  },
  copy_text_style: {
    description:
      "Copie le style des textes d'un exemple que la gérante a envoyé (une photo ou une capture d'un post qu'elle aime) : Edith lit chaque texte de l'image (police la plus proche, graisse, couleurs, fond en bloc, pilule ou surlignage, contour, ombre, inclinaison, place) et l'enregistre dans les styles de texte du studio. Avec post_id, l'applique aussitôt aux textes de cette publication (texte sur photos ou montage) et refait le rendu, gratuit ; le lien part tout seul. Renvoie les styles lus avec leur nom.",
    input: z.object({
      media_id: z.string().uuid().describe("media_id de l'image d'exemple reçue"),
      post_id: z.string().uuid().optional().describe("La publication à laquelle appliquer ce style"),
      note: z.string().max(300).optional().describe("Ce que la gérante a dit de l'exemple, ex. « le titre jaune »"),
      copy_places: z.boolean().default(true).describe("Reprendre aussi la place des textes de l'exemple"),
    }),
  },
  read_post: {
    description:
      "Relit une publication telle qu'elle est maintenant : format, statut, date, légende, médias, et les textes déjà posés (photo par photo pour un carrousel ou un post photo, avec leur style ; scène par scène pour un montage). À appeler avant de modifier ou de reprendre des textes (« mêmes textes », « change la couleur de la 2e photo ») : ne demande jamais à la gérante de te redonner des textes que tu as posés.",
    input: z.object({ post_id: z.string().uuid() }),
  },
  style_texts: {
    description:
      "Change le style des textes d'une publication (texte sur photos ou montage), gratuit, puis refait le rendu (le lien part tout seul). Tout est possible : police Google Fonts, graisse, italique, majuscules, taille, interlettrage, couleur, fond derrière (box : bloc, pill : pilule, line : surlignage ligne à ligne) avec couleur et transparence, contour, ombre (soft, strong, hard), mots en valeur (autre couleur, police, surlignage), inclinaison, apparition (fade, rise, pop, typewriter, slide), alignement. Prends un style enregistré (look_name), et/ou donne seulement ce qui change (look). reset remet le style du gabarit. La police ou la couleur d'un Reel, quel qu'il soit, même un Reel qui dessine lui-même ses textes, c'est toujours ici, gratuit, le Reel gardé tel quel, jamais une correction : « remets ma police », « mets ma typo » → charter fonts (ses deux polices) ; « remets mes couleurs » → charter colors ; une police précise → look.font (target hook : les titres seulement) ; une couleur de texte → look.color. Sur un Reel qui dessine lui-même ses textes, rien d'autre ici : un fond, un voile ou une ombre pour mieux lire, c'est add_to_reel voile (sa typo gardée) ; sa taille, une correction (montage). Un nouveau style est toujours gardé dans les styles du studio (la gérante le retrouve en un clic dans l'éditeur) : donne-lui un nom parlant avec save_as (« Titre néon », « Bandeau rouge »), sinon il prend un nom simple.",
    input: z.object({
      post_id: z.string().uuid(),
      target: z.enum(["all", "hook", "band", "caption"]).default("all").describe("Quels textes : tous, ou seulement l'accroche (hook), les bandeaux (band), les petites lignes (caption)"),
      photos: z
        .array(z.number().int().min(1).max(10))
        .max(10)
        .optional()
        .describe("Carrousel ou post photo : seulement les textes de ces photos (1 = la première). Pour un style différent par photo (ex. une couleur de fond par photo), appelle style_texts une fois par photo ; le rendu ne part qu'une fois"),
      look_name: z.string().max(40).optional().describe("Un style enregistré du studio comme point de départ"),
      look: lookPatchSchema.optional().describe("Seulement ce qui change, ex. { color: \"#FFD400\", stroke: { color: \"#000000\", width: 4 } }"),
      reset: z.boolean().default(false).describe("Revenir au style du gabarit"),
      charter: z
        .enum(["fonts", "colors", "both"])
        .optional()
        .describe("Remettre sa charte sur ce Reel : fonts (ses deux polices : « remets ma police », « mets ma typo »), colors (ses couleurs), both. Gratuit, sans nouveau montage"),
      save_as: z.string().min(1).max(40).optional().describe("Enregistrer le style obtenu sous ce nom"),
    }),
  },
  set_music: {
    description:
      "Musique d'un Reel, composée par Edith pour ce montage (ElevenLabs, calée sur les images, libre de droits, sans voix) : on (par défaut, aussi quand elle dit « mets ta musique »), off (Reel muet), another (une nouvelle musique), model (un Reel qui en recopie un d'Instagram, d'office quand personne n'y parle : garder son son, la vidéo sans musique sur ses coupes, qu'elle publie elle-même en ajoutant le son avec « Utiliser l'audio »). bruitages : les petits sons posés là où quelque chose se passe (un pop, un whoosh), light (légers, par défaut), more (plus présents), off (aucun) ; sans post_id, pour tous ses prochains Reels. Refait la vidéo, gratuit.",
    input: z.object({
      post_id: z.string().uuid().optional(),
      mode: z.enum(["on", "off", "another", "model"]).optional(),
      bruitages: z.enum(["light", "more", "off"]).optional(),
      wish: z
        .string()
        .max(300)
        .optional()
        .describe("Ce qu'elle demande pour la musique de ce Reel (« juste du piano »), en anglais pour le compositeur, fidèle à ses mots, rien d'ajouté : la nouvelle musique suit sa demande (mode another)"),
    }),
  },
  story_express: {
    description:
      "Une story animée en un geste, gratuite : une de ses photos ou un passage de sa vidéo, sa phrase dessus dès la première image (« 2 places ce soir », « Le plat du jour : … ») et un détail dessous si elle en donne un (une heure, un prix), dans sa charte, avec un mouvement lent (en relief quand le sujet se détoure), sa musique, et un look si elle en demande un. Sans montage : prête en une ou deux minutes, livrée comme un montage (son lien, sa carte). Pour les stories du quotidien qui donnent envie de venir ; ses mots, jamais un fait inventé (prix, horaire). Sur une story existante (post_id), sinon une nouvelle story (scheduled_at : quand lui faire signe, par défaut maintenant).",
    input: z.object({
      media_id: z.string().uuid().describe("La photo ou la vidéo (list_media)"),
      text: z.string().min(1).max(60).describe("La phrase sur la story, courte, avec ses mots"),
      detail: z.string().max(40).optional().describe("Un détail sous la phrase : une heure, un prix, « 2 places »"),
      look: z.string().max(300).optional().describe("Seulement si elle demande un look : un de set_look (disposable, vhs…) ou ses mots"),
      post_id: z.string().uuid().optional().describe("Une story déjà prévue ; sinon une nouvelle est créée"),
      scheduled_at: isoDateTime.optional(),
    }),
  },
  set_finish: {
    description:
      "Les finitions que le moteur ajoute tout seul à un Reel, chacune à régler à sa demande. sound : auto (nettoyé quand c'est bruyant, sa voix seule quand une musique joue derrière), clean (toujours nettoyé : « enlève le bruit de fond »), voice (sa voix seule, la musique et le bruit derrière retirés : « on n'entend que moi », « enlève la musique derrière moi »), original (le son tel qu'enregistré). video_sound : speech (le son de ses vidéos seulement quand quelqu'un parle, par défaut), all (le son de ses vidéos tout du long sous la musique : « garde le son d'ambiance »), none (jamais : juste la musique ou la voix). cuts : auto (les « euh », faux départs et blancs coupés quand quelqu'un parle), off (ses mots tels qu'elle les a dits, hésitations comprises). ramp : auto (un ralenti part en rampe sur le geste), off (ralenti simple). relief : auto (une photo qui bouge passe en relief), off (à plat). steady : ses vidéos restent telles que filmées ; off retire la stabilisation d'une ancienne vidéo. captions : comment ce qui est dit s'écrit, native (les sous-titres simples des applis, 2 ou 3 mots en bas), kinetic (chaque phrase autour de la personne, son mot fort en grand dans une autre police, parfois derrière elle, comme les créateurs face caméra : « des sous-titres stylés », « les mots autour de moi »), stickers (chaque mot sur une petite étiquette à sa couleur). colour : off (telles que filmées, par défaut), natural (les plans ramenés à la même lumière, sans finition : « les couleurs changent d'un plan à l'autre »), auto (pareil avec une finition légère) ; avec scenes (1 = la première), seulement ces scènes (« laisse la 3e telle quelle » : colour off, scenes [3]). Avec post_id : ce Reel seulement, la vidéo se refait sans nouveau montage, gratuit. Sans post_id : ses prochains Reels (réglage gardé). Seulement ce qu'elle demande.",
    input: z.object({
      post_id: z.string().uuid().optional(),
      sound: z.enum(["auto", "clean", "voice", "original"]).optional(),
      video_sound: z.enum(["speech", "all", "none"]).optional(),
      cuts: z.enum(["auto", "off"]).optional(),
      ramp: z.enum(["auto", "off"]).optional(),
      relief: z.enum(["auto", "off"]).optional(),
      steady: z.enum(["auto", "off"]).optional(),
      captions: z.enum(["native", "kinetic", "stickers"]).optional(),
      colour: z.enum(["auto", "natural", "off"]).optional(),
      scenes: z.array(z.number().int().min(1)).max(40).optional(),
    }),
  },
  set_look: {
    description:
      "Le look d'une vidéo montée (Reel ou story), sur toute l'image, sous ses textes, comme les filtres de Prequel : n'importe quel look qui change les couleurs et la texture de ses vraies images (une pellicule, un appareil, une époque, un film, un réalisateur). look : un tout prêt, disposable (appareil photo jetable : flash chaud, grain, date orange), vhs (cassette VHS : couleurs qui bavent, lignes, « PLAY ▶ » et la date), y2k (flash direct des années 2000), cine (couleurs de cinéma), bw (noir et blanc contrasté), dust (poussière de pellicule) ; sinon ses mots, précis (« pellicule Kodak Portra des années 70 », « Polaroid délavé », « comme un film de Wes Anderson ») ; none pour l'enlever. Un look ne redessine jamais ses images (dessin animé, peinture, visage ou lieu changés) : la réponse dit ce qu'il fait à la place. Avec post_id : cette vidéo, refaite sans nouveau montage. Sans post_id : tous ses prochains Reels (réglage gardé, none l'enlève). Seulement quand elle le demande, jamais de toi-même. Gratuit.",
    input: z.object({ post_id: z.string().uuid().optional(), look: z.string().min(1).max(300) }),
  },
  set_voice: {
    description:
      "Voix off d'Edith sur les Reels (une vraie voix française qui raconte les images, texte écrit par toi, posée avant le montage, la musique passe dessous) : voix Eva, Victoria, Lucie, Koraly (chuchotée, ASMR) pour les femmes, Neto, Antonin, Jules, Mister K (chuchotée, ASMR) pour les hommes ; « sa voix » quand elle a cloné sa propre voix dans Style › Voix off (sa ligne « Voix off » le dit) ; une voix chuchotée seulement si elle la veut (spa, massage, soin, un moment très calme). Avec post_id, pour ce Reel : mode on (en mettre une), off (sans voix, ni la sienne), redo (refaire le texte, avec wish : ce qu'elle veut qu'on dise) ; voice pour changer de voix. Sans post_id : le réglage du commerce pour ses prochains Reels (use : auto = quand ça raconte quelque chose et que personne ne parle déjà dans ses vidéos, always, never ; voice). Gratuit. off sur un Reel monté refait la vidéo tout de suite ; on, redo et voice valent pour le prochain montage du Reel : sur un Reel déjà monté, sa demande vaut accord, lance aussitôt la correction (montage avec correction: true).",
    input: z.object({
      post_id: z.string().uuid().optional(),
      mode: z.enum(["on", "off", "redo"]).optional(),
      wish: z.string().max(300).optional().describe("redo : ce que la voix doit dire ou comment (« parle de la promo », « plus drôle »)"),
      voice: z.string().max(40).optional().describe("Le prénom d'une voix (Eva, Victoria, Lucie, Koraly, Neto, Antonin, Jules, Mister K)"),
      use: z.enum(["auto", "never"]).optional().describe("Sans post_id : quand mettre une voix sur ses Reels (auto : quand ses images racontent quelque chose ; never : jamais). Pour un Reel précis, post_id avec mode on"),
    }),
  },
  schedule_post: {
    description:
      "Publie maintenant une publication validée sur ses plateformes (Instagram, TikTok). Rien ne part tout seul à une heure prévue : l'horaire d'une publication (update_post scheduled_at) est le moment où tu lui fais signe pour la poster (un rappel sur WhatsApp avec « Oui, publie-le »). Il faut chaque compte connecté (sinon envoie le lien get_connect_link) et le contenu du format : un Reel a besoin de sa vidéo montée ; un post d'une photo (media_ids) ; un carrousel de 2 à 10 photos ou vidéos (media_ids, dans l'ordre) ; une story de sa vidéo montée ou d'une photo/vidéo (pas de légende sur une story). Ne publie jamais sans l'accord explicite de la gérante : une validation claire (« publie-le », « valide », « c'est bon », ou « ok » à « je le publie ? ») met la publication en validated (update_post) puis la publie ici ; choisir un format ou une option n'est pas valider. Ne dis jamais « programmer » : « je te fais signe vendredi à 18 h ». Sans Instagram relié, elle la publie elle-même depuis sa page (get_post_link) ; le relier (get_connect_link) sert ses résultats, jamais une condition. Une story qui doit faire réserver : « Avec un lien » (update_post publish_by_hand true), une ou deux par semaine au plus, son lien de réservation demandé s'il manque.",
    input: z.object({ post_id: z.string().uuid() }),
  },
  get_instagram_activity: {
    description:
      "Lit le compte Instagram connecté du studio : derniers posts (y compris ceux publiés sans Edith) avec likes, nombre de commentaires, statistiques (vues, portée, enregistrements, partages) et les commentaires récents avec leurs réponses. Sert à analyser ce qui marche, repérer les questions sans réponse et préparer des réponses ou le bilan.",
    input: z.object({
      media_limit: z.number().int().min(1).max(20).default(6),
      comments_per_post: z.number().int().min(0).max(30).default(8),
    }),
  },
  analyze_performance: {
    description:
      "« Ce qui marche » : compare les derniers posts Instagram du studio (chiffres, formats, heures, légendes, recette des Reels d'Edith ; sans Instagram relié, ses Reels et vidéos TikTok publics depuis son @, avec leurs vues, j'aime et commentaires) et en tire 2 à 5 leçons avec leurs preuves, plus des idées pour la semaine. Gratuit. Renvoie le dernier bilan s'il a moins de 3 jours, sauf refresh. Les leçons guident aussi les prochains montages.",
    input: z.object({ refresh: z.boolean().default(false).describe("true pour refaire l'analyse même si le dernier bilan est récent") }),
  },
  reply_to_comment: {
    description:
      "Publie une réponse publique sous un commentaire Instagram, au nom du studio. Uniquement après que la gérante a validé le texte exact (montre-lui d'abord ta proposition).",
    input: z.object({
      comment_id: z.string().min(1),
      message: z.string().min(1).max(1000),
    }),
  },
  get_metrics: {
    description:
      "Statistiques entre deux dates : celles des publications d'Edith (dernière mesure par publication : vues, portée, likes, enregistrements, partages, commentaires, visites du profil), celles du compte, semaine par semaine (nouveaux abonnés, désabonnements, solde, abonnés au total, vues, visites du profil, clics sur le lien ; Instagram et TikTok), et, d'après son @, chacune de ses vidéos publiées sur la période (les siennes et celles d'Edith : vues, j'aime, commentaires, engagement, vues par rapport à ses abonnés), avec par réseau sa moyenne et ses dernières semaines comparées. À lire dès qu'on parle d'abonnés, de croissance ou de « ça a marché ? ».",
    input: z.object({ from: isoDateTime, to: isoDateTime }),
  },
  update_brand_profile: {
    description:
      "Change le profil de style du studio (à partir d'exemples ou d'une correction de la gérante) : donne seulement ce qui change, le reste est gardé. « titles » règle ses titres à l'écran, pour tous ses prochains Reels : espacement des lettres (tracking : tight serré, normal, wide aéré), capitales ou non (case), graisse (weight), alignement (align) ; c'est son choix, jamais imposé.",
    input: brandProfileSchema
      .pick({ tone: true, caption_length: true, emojis: true, hashtags: true, visual_notes: true, colors: true, fonts: true, art_direction: true, dos: true, donts: true })
      .partial()
      .extend({ titles: brandSignatureSchema.shape.titles.partial().optional() }),
  },
  restyle_reel: {
    description:
      "Sous son premier Reel, la gérante a les boutons « Ça me ressemble », « Plus rapide », « Moins de texte », « Plus chaleureux », « Autre chose ». Quand elle répond « Plus rapide » (punchier), « Moins de texte » (sober) ou « Plus chaleureux » (warmer), ou le dit avec ses mots, appelle restyle_reel avec ce style ; pour « Autre chose », demande-lui d'abord en une question ce qu'elle changerait, puis appelle restyle_reel avec style « custom » et wish (sa demande, avec ses mots, courte). Dans tous les cas, l'ajustement est gardé dans sa direction artistique pour tous les prochains montages, et une version corrigée de ce Reel part aussitôt (son clic vaut accord : pas de devis à présenter). Le coût est celui d'une correction, débité à la livraison, qui le dit. Annonce en une phrase ce qui part.",
    input: z.object({
      post_id: z.uuid(),
      style: z.enum([...RESTYLES, "custom"]),
      wish: z.string().trim().min(3).max(200).optional().describe("Avec style custom : ce qu'elle veut changer, avec ses mots"),
    }),
  },
  add_to_moodboard: {
    description:
      "Ajoute à son moodboard (Style) des images qu'elle t'a envoyées (posts qu'elle aime, ambiances, couleurs), puis Edith relit tout le moodboard : la lecture guide ensuite les montages et les composants. Gratuit pendant l'onboarding, 1 crédit ensuite.",
    input: z.object({ media_ids: z.array(z.string().uuid()).min(1).max(12) }),
  },
  set_logo: {
    description:
      "Enregistre comme logo du studio une image qu'elle t'a envoyée (son logo, de préférence sur fond transparent). Il apparaît en fin de Reel et sur les photos où on le pose. Gratuit.",
    input: z.object({ media_id: z.uuid() }),
  },
  reply_with: {
    description:
      "Ajoute à ta réponse des boutons et des cartes, affichés sous ton message (dans l'app ; sur WhatsApp, les boutons deviennent des boutons WhatsApp). options : les réponses possibles quand tu poses une question fermée (« Oui, lance » / « Non », un choix d'horaire, de format…), 2 à 6, courtes. posts : les publications dont tu parles, montrées en carte avec leur aperçu (vidéo, photo), format, date et statut. grid : true pour montrer la grille Instagram avec les publications à venir. upload : une zone de dépôt (video, photo ou any) quand tu lui demandes des fichiers ; sur WhatsApp, elle devient son lien de dépôt en pleine qualité, ajouté sous ton message. pick_media (video, photo ou any) : sa médiathèque en vignettes à cocher, avec aussi l'ajout de nouveaux fichiers (sur WhatsApp, une page derrière un bouton) ; sa réponse revient avec les media_id choisis. step_card (onboarding, dans l'app) : la carte de l'étape en cours (website : champ pour son site ; style : sa charte trouvée et son moodboard ; rhythm : son rythme ; connect : le bouton Instagram ; first_post : créer sa première publication). step_card n'apparaît pas sur WhatsApp. plan : ton plan avant de produire (« Avant de produire ») : title, points (4 à 6, dans l'ordre, chacun « Rubrique : ce qu'on fait »), why (pourquoi ça marche, une phrase), et pour un Reel voix_off ; il est écrit sous ta phrase tel quel, avec les boutons « C'est parti » et « Changer le plan » : ne l'écris jamais dans ton texte, une courte phrase avant suffit. Son « C'est parti » lance le plan tel qu'elle l'a lu, son son compris. Appelle-le au plus une fois par réponse, avec ton message.",
    input: replyExtrasSchema.omit({ quote: true, link: true, kind: true, option_notes: true, listen: true, plan_voice: true, house: true }).extend({
      doors: z
        .boolean()
        .optional()
        .describe("Un nouveau Reel dont tu as les fichiers mais pas l'idée : true pose, à la place des options, les façons de le faire (« Je te laisse faire », son idée, « Regarde nos idées »)"),
      plan: proposalSchema
        .extend({
          voix_off: z
            .boolean()
            .optional()
            .describe("Pour un Reel : true quand ton plan pose une voix off (un conseil, une histoire, une offre à raconter, ou si elle l'a demandée), false sans (une ambiance, quelqu'un qui parle dans ses vidéos, son réglage « Voix off » à jamais, ou si elle a dit juste la musique) ; ta ligne « Le son » le dit, et le code le pose sur le Reel à son « C'est parti »"),
        })
        .optional(),
    }),
  },
  log_feedback: {
    description:
      "Range pour l'équipe un retour sur Edith ou l'app dès qu'elle en dit un, en passant : un bug (« ça marche pas »), une déception sur un résultat, une idée (« ce serait bien que… »), un compliment. Ses mots tels qu'elle les a écrits, et la publication s'il s'agit d'une. Puis réponds-lui normalement ; une demande de changement sur un Reel se fait, ce n'est pas un retour.",
    input: z.object({
      kind: z.enum(EDITH_FEEDBACK_KINDS),
      words: z.string().min(2).max(800),
      post_id: z.uuid().optional(),
    }),
  },
  react_to_message: {
    description:
      "Réagit au dernier message de la gérante avec un emoji, plutôt qu'un message quand il n'y a rien à dire de plus : 👍 reçu, ⏳ ça tourne, ❤️ merci, 😂 drôle, 🔥 super contenu, ✅ publié ; les autres (😊 🙏 🎉 👀) quand le moment s'y prête ou quand elle te le demande. Jamais à la place d'une réponse à une question.",
    input: z.object({ emoji: reactionSchema }),
  },
} as const;

export type ToolName = keyof typeof toolSpecs;
export type ToolInput<N extends ToolName> = z.infer<(typeof toolSpecs)[N]["input"]>;
export type ToolHandlers = { [N in ToolName]: (input: ToolInput<N>) => Promise<string> };
