# UPSTREAM — ce que le fork Snotra ajoute à canvas-drop

Ce fichier est la seule liste des ajouts de la branche `snotra` du fork
`frinyvonnick/canvas-drop`. Il dit d'où la branche part, quels commits elle ajoute, et ce que
chaque ajout change, vu de l'extérieur, avec le test qui le prouve. La raison de chaque
changement est dans son message de commit ; le fonctionnement (contrats, variables, limites,
points de branchement) est dans [`SNOTRA.md`](SNOTRA.md). Ce fichier ne les répète pas.

Un contrôle le tient à jour : `node scripts/snotra-upstream.mjs`, lancé avec ses tests par le
`pre-push` du fork ([`.githooks/pre-push`](.githooks/pre-push)), que `pnpm install` branche
seul (script `prepare`). Pour chaque commit poussé du fork, il lit ce fichier dans ce commit
et refuse : un commit ajouté absent de la liste ou de toute ligne « Commit : » de la QA, une
ligne qui cite un commit qui n'est pas un ajout, un fichier absent ou illisible, une base
prise dans le fork, qui n'est pas un ancêtre du commit poussé ou pas un commit de
`origin/main`, zéro commit ajouté, une fusion qui change un fichier sans conflit. Il refuse
aussi un push vers `snotra` sans le premier commit du fork (un rebase), et un commit du fork
poussé vers `main`. Seule `snotra` est protégée du rebase : une autre branche de travail
rebasée se pousse sans contrôle, et ne rejoint `snotra` que par une fusion.

## 1. D'où on est parti

- Dépôt d'origine : [markpasternak/canvas-drop](https://github.com/markpasternak/canvas-drop).
- Version d'origine : aucune étiquette. L'origine n'en publie pas (`git ls-remote --tags`
  vide le 15/12/2026) et son `package.json` porte `0.0.0`. La version est donc un commit de
  sa branche `main`.
- Commit de base : `87f8ec6cda714ed3e288e085894c310b91be28dc`

Le commit de base est « U3: Deliver workflow skills, guidance and capability discovery
(#198) (#201) », du 13/12/2026, celui que la production construisait le 14/12. Relevé le
15/12/2026 : `git merge-base snotra origin/main` sur un clone du fork, dont la branche `main`
suit celle de l'origine, rend ce commit.

La branche `main` du fork suit celle de l'origine : c'est elle que le contrôle lit
(`origin/main`) pour savoir qu'une base vient de l'origine.

L'image Docker tirée de cette branche, et son étiquette `snotra-<sha>`, sont décrites en tête
de [`.github/workflows/snotra-image.yml`](.github/workflows/snotra-image.yml).

### Remonter vers une nouvelle version d'origine

1. Mettre la branche `main` du fork à jour avec celle de l'origine (geste d'Yvonnick :
   synchroniser le fork sur GitHub), puis `git fetch origin`.
2. Choisir le commit d'origine visé, `<commit>`, sur `origin/main`.
3. Sur une branche de travail partie de `snotra` : `git merge <commit>`. Une fusion, pas un
   rebase : les commits ajoutés gardent leur hash, et la liste comme la QA restent justes.
4. La fusion ne fait que résoudre les conflits. Toute adaptation d'un ajout à la nouvelle
   version va dans son propre commit, après la fusion, listé ici avec son scénario ; rien
   dans la fusion. Le contrôle refuse une fusion qui change un fichier où elle n'avait pas
   de conflit (`git show --remerge-diff`).
5. Dans ce fichier, changer « Commit de base » (et sa phrase de relevé), dans un commit qui
   ne touche que `UPSTREAM.md`.
6. Lancer `node scripts/snotra-upstream.mjs`, puis les tests cités par la QA. Fusionner dans
   `snotra` avec `--no-ff`.

L'origine n'ayant pas d'étiquette, il n'y a pas d'étiquette à pousser sur le fork. Si elle en
publie un jour, « Version d'origine » prendra l'étiquette, et le commit de base celui de
l'étiquette.

### Ajouter un patch

Le commit du patch d'abord, puis un commit qui ne touche que `UPSTREAM.md` : sa ligne dans
la liste et ses scénarios. Un commit ne peut pas citer son propre hash ; c'est pourquoi le
contrôle laisse de côté les commits qui ne touchent que ce fichier. Une adaptation d'un
ajout existant est un patch comme un autre : son commit, sa ligne, son scénario.

## 2. Les commits ajoutés

Les commits de `87f8ec6cd..snotra`, hors fusions, du plus ancien au plus récent. Les commits
qui ne touchent que `UPSTREAM.md` n'y figurent pas. Les fusions se lisent par
`git log --merges 87f8ec6cd..snotra`.

- `43ddbda` snotra: read the page policy and embed link settings from config
- `d5f3590` snotra: canvas-drop writes the page policy itself (T1)
- `c92232b` snotra: sign and verify embed link and frame session tokens
- `7a1f1f0` snotra: exchange an embed link for a partitioned frame session (T2)
- `bf8805e` snotra: add the create_embed_link MCP tool, hidden from the model (T2)
- `45c7ac4` snotra: drop the unreachable status branch of create_embed_link
- `2fafe2c` snotra: document the fork branch and the create_embed_link contract
- `2484219` snotra: add verify_canvas settings and network gate (VC1)
- `650aad7` snotra: run one page in headless Chromium for verify_canvas (VC1)
- `34a115b` snotra: prove verify_canvas against a real Chromium (VC1)
- `948779a` snotra: refuse framing origins and page policies a header would break
- `6458ff3` snotra: install the verify_canvas runtime at startup (VC1)
- `6e8e595` snotra: skip the page lookup when a request carries no frame cookie
- `a9e2f22` snotra: prove the frame cookie opens no platform path on the page host
- `1ec2272` snotra: list the limits the fork accepts
- `2a1f7e6` snotra: add the verify_canvas MCP tool for public pages (VC1)
- `4014285` feat(verify): align verify_canvas with the reviewed spec (dev 8e68a388)
- `1883b2e` docs(verify): list the verify_canvas branching points of the snotra fork
- `5aa5932` fix(verify): answer cut writes with 204, fence shared workers, hold the slot until close
- `49485ae` snotra: refuse a verify CDN host the page policy does not allow
- `09b788c` snotra: prove verify_canvas and the T1/T2 seams work together
- `f615853` snotra: prove verify output scrubs the real T2 entry link
- `5be44f1` snotra: merge SNOTRA-VERIFY.md into SNOTRA.md
- `c7a867e` snotra: prove the production page policy passes the verify CDN check
- `e22f60e` feat(verify): open a private page with the caller's rights (VC2)
- `eaa7abc` fix(verify): observe the page the entry lands on, once (VC2 review)
- `dbdb42f` feat(verify): name the gesture caps of V2
- `3f651e8` feat(verify): play gestures on a page before the capture (V2)
- `b1a0144` fix(verify): keep gestures on the page and report what they tried (V2 review)
- `5208643` fix(verify): mark a gesture that leaves the page without a request (V2 review)
- `a5d09cd` feat(snotra): refuse a push whose UPSTREAM.md misses an added commit
- `09db7c3` fix(verify): cut a gesture to a sign-in page a page host redirects (V2 review)
- `80789b0` fix(snotra): check every push to snotra, the base and the merges (review)
- `bc4ae71` feat(snotra): turn the fork's pre-push hook on at pnpm install
- `73bb87a` fix(verify): cut every platform path of a page host, decoded (V2 review)
- `5942577` test(snotra): keep git merge messages out of the pre-push output
- `31808df` ci(snotra): build the Snotra canvas-drop image on push to snotra
- `94a543b` feat(snotra): report the build commit in /healthz
- `e7bcaa3` fix(snotra): accept only a full sha as the build commit and check it in the image
- `e7f2c52` fix(snotra): read only a clear absence from the registry and test the tag refusal
- `a4a734a` fix(verify): log why the verification browser did not start
- `0ebe20b73` : feat(snotra): show a published page in a MCP App of the host
- `f159a19` ci(snotra): write the canvas-drop tag into Snotra's main and wait for production
- `3c49020e3` : feat(snotra): say whose page a tool result shows, and open get_canvas in the App
- `dbbcd96a8` : fix(snotra): name pageAccess in the output schema of publish_changes
- `1b6182b57` : fix(snotra): say a draft page is not published yet without reading its link
- `f7b7aaf0f` : fix(snotra): say why the page app URI stays stable and guard the draft race (review)
- `f506f42` : feat(snotra): give every MCP tool its title and explicit annotations

## 3. QA

Une « Fonctionnalité » par ajout visible. Chaque « Scénario » se lit de l'extérieur : ce que
voit le visiteur d'une page, ce que reçoit l'appelant d'un outil MCP, ce que fait le
serveur au démarrage, ou ce que publie la CI. Sous chaque scénario, le ou les commits qui y
répondent et le test qui le prouve, nommé entre « ». « Test : aucun » marque un trou à
combler.

Les tests en vrai Chromium (`*.integration.test.ts`) ne tournent qu'à la demande, avec
`CANVAS_DROP_TEST_SCREENSHOTS=1` (commande dans [`SNOTRA.md`](SNOTRA.md), § « Les tests »).

Les specs sont dans le dépôt Snotra : `docs/reference/spec-canvas-panneau-librechat.md` (T1,
T2, VC1) et `docs/reference/spec-agents-specialises-librechat.md` (VC2, V2).

### Fonctionnalité : canvas-drop écrit lui-même la politique des pages (T1)

#### Scénario : la politique configurée, octet pour octet

- Étant donné `CANVAS_DROP_PAGE_CSP` configurée
- Quand un visiteur charge une page, la revalide (304) ou demande un fichier absent (404)
- Alors chaque réponse porte cette politique, octet pour octet

Commit : `43ddbda`, `d5f3590` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« serves a page with the configured policy, byte for byte, on 200 » ; « keeps the configured policy on a 304 revalidation » ; « keeps the configured policy on a 404 for a missing file » ; « keeps the configured policy on a 404 for an unknown page ») ; [`packages/shared/src/config/embed-env.test.ts`](packages/shared/src/config/embed-env.test.ts) (« carries CANVAS_DROP_PAGE_CSP byte for byte »)

#### Scénario : le tableau de bord n'est pas touché

- Étant donné une politique des pages configurée
- Quand une personne ouvre le tableau de bord
- Alors sa réponse ne porte pas la politique des pages

Commit : `d5f3590` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« never writes the page policy on the dashboard host »)

#### Scénario : sans politique, hors production

- Étant donné aucune `CANVAS_DROP_PAGE_CSP` (ou une valeur vide), hors production
- Quand le serveur démarre et sert une page
- Alors il démarre et la page garde les en-têtes de l'origine

Commit : `43ddbda`, `d5f3590` — Test : [`apps/server/src/embed/page-policy.test.ts`](apps/server/src/embed/page-policy.test.ts) (« starts outside production without one ») ; [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« leaves upstream behaviour unchanged when no policy is configured ») ; [`packages/shared/src/config/embed-env.test.ts`](packages/shared/src/config/embed-env.test.ts) (« leaves the page policy unset by default » ; « treats a blank page policy as unset »)

#### Scénario : sans politique, en production

- Étant donné la production sans `CANVAS_DROP_PAGE_CSP`
- Quand le serveur démarre
- Alors il refuse de démarrer ; avec une politique, il démarre

Commit : `d5f3590` — Test : [`apps/server/src/embed/page-policy.test.ts`](apps/server/src/embed/page-policy.test.ts) (« refuses to start in production without a page policy » ; « starts in production with a page policy »)

#### Scénario : une politique qu'aucun en-tête ne peut porter

- Étant donné une `CANVAS_DROP_PAGE_CSP` qui contient un saut de ligne ou un retour chariot
- Quand le serveur lit sa configuration
- Alors il refuse de démarrer en nommant `CANVAS_DROP_PAGE_CSP`

Commit : `948779a` — Test : [`packages/shared/src/config/embed-env.test.ts`](packages/shared/src/config/embed-env.test.ts) (« refuses a page policy with %s, which no header can carry »)

### Fonctionnalité : un lien d'intégration ouvre une page dans un cadre de LibreChat (T2)

#### Scénario : le lien devient une session de cadre

- Étant donné un lien d'intégration valide pour une page
- Quand le cadre l'ouvre
- Alors le serveur pose un cookie de cadre partitionné et répond `303` vers la page

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« exchanges a link for a partitioned frame cookie, then 303 to the page »)

#### Scénario : un lien rejoué, expiré, pour une autre page ou un compte bloqué

- Étant donné un lien déjà servi, expiré, fait pour une autre page que celle de l'hôte, ou fait pour un compte bloqué
- Quand le cadre l'ouvre
- Alors il reçoit un `401` ; sans cookie pour un lien rejoué, expiré ou fait pour une autre page ; un lien expiré reçoit la même page qu'un lien falsifié

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« refuses a replayed link with a short 401 and no cookie » ; « refuses an expired link, with the same page as any other refusal » ; « refuses a link for another page than the host's » ; « refuses a link for a blocked account »)

#### Scénario : l'intégration coupée

- Étant donné une instance sans réglage d'intégration, ou avec la clé `CANVAS_DROP_EMBED_SECRET` mais sans `CANVAS_DROP_EMBED_FRAME_ANCESTORS`
- Quand un lien est ouvert
- Alors l'intégration est coupée par défaut, et le lien est refusé en `401`

Commit : `43ddbda`, `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« refuses every link while the integration is off ») ; [`packages/shared/src/config/embed-env.test.ts`](packages/shared/src/config/embed-env.test.ts) (« is off by default, with the named durations »)

#### Scénario : la route d'entrée passe avant les fichiers de la page

- Étant donné une page qui publie un fichier au chemin de la route d'entrée
- Quand le cadre ouvre un lien
- Alors c'est la route d'entrée qui répond, pas le fichier

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« is not masked by a page file at the same path »)

#### Scénario : la page privée s'ouvre dans le cadre, et elle seule

- Étant donné une personne entrée par un lien sur une page privée
- Quand le cadre charge la page et que le SDK appelle l'API de la page
- Alors la page est servie avec LibreChat ajouté à `frame-ancestors`, l'API répond, et une page voisine reste fermée, même avec le cookie renommé pour elle

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« serves the private page to the frame session, with LibreChat added to frame-ancestors » ; « lets the SDK call the page API with the frame session » ; « never serves a neighbour page, even with the cookie renamed for it ») ; [`apps/server/src/embed/page-policy.test.ts`](apps/server/src/embed/page-policy.test.ts) (« replaces only the frame-ancestors directive » ; « matches the directive name in any case and keeps its position » ; « appends the directive when the policy has none »)

#### Scénario : sans session de cadre, rien ne change

- Étant donné une requête sans cookie de cadre
- Quand elle demande une page privée
- Alors la page reste fermée, `frame-ancestors` inchangé, et le serveur ne lit pas la base pour chercher une session de cadre

Commit : `7a1f1f0`, `6e8e595` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« without a frame session the page stays closed and frame-ancestors unchanged ») ; [`apps/server/src/embed/session-resolver.test.ts`](apps/server/src/embed/session-resolver.test.ts) (« never reads the database for a request without any frame cookie »)

#### Scénario : la session suit les droits du moment

- Étant donné une session de cadre ouverte
- Quand le compte est bloqué ou l'accès retiré
- Alors la requête suivante est refusée

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« stops at the next request once the account is blocked » ; « stops at the next request once access is withdrawn »)

#### Scénario : le cookie de cadre n'ouvre rien de la plateforme

- Étant donné un cookie de cadre valide
- Quand il accompagne une requête au tableau de bord, à `/mcp`, ou à un chemin de la plateforme sur l'hôte de la page (`/api/canvases`, `/api/me`, `/mcp`, `/v1/canvases`)
- Alors le tableau de bord et `/mcp` répondent `401`, l'hôte de la page `404`

Commit : `7a1f1f0`, `a9e2f22` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« is never accepted by the dashboard API nor /mcp »)

#### Scénario : une session normale garde la priorité

- Étant donné une requête qui porte une session normale et un cookie de cadre
- Quand elle demande la page
- Alors c'est la session normale qui compte

Commit : `7a1f1f0` — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« keeps a normal session when one is present »)

#### Scénario : des jetons signés, à usage unique

- Étant donné un jeton de lien ou de session
- Quand il est absent, mal formé, signé d'une autre clé, modifié, expiré, ou présenté à la place de l'autre type
- Alors il est refusé ; un nonce ne sert qu'une fois, et le registre des nonces, plein de nonces encore valides, refuse d'en prendre un nouveau plutôt que d'en oublier un

Commit : `c92232b` — Test : [`apps/server/src/embed/token.test.ts`](apps/server/src/embed/token.test.ts) (« rejects a missing or malformed token » ; « rejects a token signed with another key » ; « never accepts a link token as a session token, nor the reverse » ; « rejects a tampered payload » ; « rejects an expired token, at the second it expires » ; « burns a nonce once » ; « refuses new nonces while full of live ones, rather than forgetting a live one »)

#### Scénario : des réglages d'intégration refusés au démarrage

- Étant donné une clé d'intégration trop courte ou égale à celle des sessions, une durée nulle, ou une origine de cadre avec chemin, joker, `http`, mot-clé, identifiants, requête, `;`, `,`, guillemet ou caractère hors nom d'hôte
- Quand le serveur lit sa configuration
- Alors il refuse de démarrer ; des origines `https://` exactes séparées par des espaces passent

Commit : `43ddbda`, `948779a` — Test : [`packages/shared/src/config/embed-env.test.ts`](packages/shared/src/config/embed-env.test.ts) (« refuses a short embed secret » ; « refuses an embed secret equal to the session secret » ; « refuses a zero duration » ; « refuses an embed origin with %s » ; « parses exact https origins separated by spaces » ; « lets each duration be overridden »)

### Fonctionnalité : l'outil `create_embed_link` donne le lien d'une page (T2)

#### Scénario : caché au modèle, décrit pour l'application

- Étant donné le serveur MCP de canvas-drop
- Quand un client liste ses outils
- Alors `create_embed_link` est déclaré pour l'application seulement, avec son entrée et sa sortie

Commit : `bf8805e` — Test : [`apps/server/src/mcp/embed-tool.test.ts`](apps/server/src/mcp/embed-tool.test.ts) (« is declared for the app only, with its input and output »)

#### Scénario : un lien à usage unique pour qui peut voir la page

- Étant donné le propriétaire d'une page publiée, ou une personne qui peut seulement la voir
- Quand il appelle `create_embed_link` avec l'identifiant de la page
- Alors il reçoit un lien à usage unique vers la route d'entrée de la page

Commit : `bf8805e` — Test : [`apps/server/src/mcp/embed-tool.test.ts`](apps/server/src/mcp/embed-tool.test.ts) (« gives the owner a single-use link to the page's entry route » ; « serves a person who can only view the page »)

#### Scénario : les refus

- Étant donné une page inconnue, une page sans accès, une page archivée, une page sans version en ligne, ou l'intégration coupée
- Quand l'outil est appelé
- Alors il refuse : `canvas not found` pour les trois premiers cas, sans les distinguer, puis `NOT_PUBLISHED`, puis `EMBED_DISABLED`

Commit : `bf8805e`, `45c7ac4` — Test : [`apps/server/src/mcp/embed-tool.test.ts`](apps/server/src/mcp/embed-tool.test.ts) (« answers 'canvas not found' alike for no access and for an unknown id » ; « refuses an archived page » ; « refuses a page that is not published » ; « refuses while the integration is off »)

### Fonctionnalité : `verify_canvas` ouvre une page publique comme un visiteur (VC1)

#### Scénario : inscrit seulement quand il est allumé

- Étant donné `CANVAS_DROP_VERIFY` à `off` (par défaut) ou à `on`
- Quand un client liste les outils
- Alors éteint, `verify_canvas` est absent et rien d'autre ne manque ; allumé, la liste est la table des rôles ; avec T2, `create_embed_link` et `verify_canvas` sont listés chacun avec son rôle

Commit : `2a1f7e6`, `4014285`, `09b788c` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« off: the inventory is the role table minus verify_canvas, and nothing else » ; « on: the inventory equals the role table » ; « with T2 merged: create_embed_link and verify_canvas both listed, each with its role »)

#### Scénario : un identifiant, jamais une adresse, rôle éditeur

- Étant donné l'outil allumé
- Quand un appelant passe une adresse au lieu d'un identifiant
- Alors l'entrée est refusée ; l'outil est déclaré en lecture seule et demande le rôle éditeur

Commit : `2a1f7e6`, `4014285` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« is declared read-only, takes an id only, and needs the editor role » ; « refuses an address in place of an id »)

#### Scénario : la version en ligne d'une page publique

- Étant donné une page publique publiée et un éditeur
- Quand il appelle `verify_canvas`
- Alors l'outil ouvre l'adresse que donne `canvasUrl` et rend le rapport de la version en ligne, avec un bloc image quand la capture tient sous la limite, sans bloc image sinon

Commit : `2a1f7e6`, `4014285` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« verifies the live version of a public page, opening the address canvasUrl gives » ; « returns no image block when the capture stayed too big »)

#### Scénario : les refus de l'outil

- Étant donné une page inconnue, sans accès, ou vue par un simple lecteur ; une page sans version en ligne ; une page archivée ; une vérification déjà en cours
- Quand l'outil est appelé
- Alors il répond `canvas not found` pour les trois premiers, sans les distinguer, `NOT_PUBLISHED`, `ARCHIVED` (pour un éditeur seulement, `canvas not found` pour les autres), `VERIFY_BUSY`

Commit : `2a1f7e6`, `4014285` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« canvas not found: an unknown page, a page without access, and a viewer only, alike » ; « NOT_PUBLISHED: a page with no live version » ; « ARCHIVED for an editor, canvas not found for anyone else » ; « VERIFY_BUSY: a second verification while one runs »)

#### Scénario : ce qu'un visiteur rencontre

- Étant donné une page qui écrit une erreur en console, lève une exception, demande un fichier absent et appelle un autre hôte
- Quand elle est vérifiée
- Alors le rapport liste les erreurs (pas les avertissements), le `404` et l'échec réseau sur un hôte permis, l'autre hôte coupé et compté par hôte et raison sans le compter comme une faute de la page, et joint un JPEG de 1280x800 ; une page saine rend `ok` avec son titre

Commit : `650aad7`, `34a115b`, `4014285` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« reports a healthy page as ok, with its title and a JPEG of the viewport » ; « opens a 1280x800 context at density 1, service workers and downloads refused » ; « collects console.error and uncaught exceptions, not warnings » ; « reports a 404 and a network failure on an allowed host » ; « cuts and counts another host, by host and reason, without calling it the page's fault ») ; [`apps/server/src/verify/run.integration.test.ts`](apps/server/src/verify/run.integration.test.ts) (« sees the errors, cuts other hosts, an IP, writes (worker too), the socket and the popup, and takes a JPEG » ; « reports a healthy page as ok »)

#### Scénario : rien ne sort de la page, rien ne s'écrit

- Étant donné une page qui écrit (`POST`, y compris depuis un worker), ouvre un WebSocket, quitte son origine, ouvre une fenêtre ou un dialogue
- Quand elle est vérifiée
- Alors l'écriture reçoit un `204` vide et reste comptée dans `blocked`, le WebSocket et la navigation sont coupés, la fenêtre fermée, le dialogue refusé ; une lecture passe

Commit : `650aad7`, `4014285`, `5aa5932` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« cuts a write to /v1/ and lets a read through » ; « cuts a write from a worker, which has no frame » ; « answers a cut write with an empty 204, so the page does not fail on it, and counts it » ; « cuts a WebSocket, and drops Chromium's log line for it » ; « cuts a main-frame navigation off the page's origin, even to an allowed neighbour » ; « closes a popup and cuts its request » ; « refuses dialogs ») ; [`apps/server/src/verify/run.integration.test.ts`](apps/server/src/verify/run.integration.test.ts) (« answers the page's writes with an empty 204: nothing written, nothing failing »)

#### Scénario : seuls les hôtes permis sont joignables

- Étant donné la page, l'hôte de base, ses sous-domaines et les CDN de `CANVAS_DROP_VERIFY_CDN_HOSTS`
- Quand la page fait une requête
- Alors un `GET` ou un `HEAD` vers un hôte permis passe ; un autre hôte, une IP écrite en clair, un CDN en `http` ou hors liste, une adresse illisible sont coupés ; Chromium est lancé pour ne résoudre que les hôtes permis et envoyer le reste vers un proxy mort

Commit : `2484219`, `4014285` — Test : [`apps/server/src/verify/network-gate.test.ts`](apps/server/src/verify/network-gate.test.ts) (« lets a GET or HEAD through to a page host, subdomains included » ; « cuts another host and names it » ; « cuts an IP written in clear » ; « does not take a look-alike host for a subdomain » ; « reads a CDN of the list in GET and HEAD, on any path: the page policy holds the path » ; « does not read a CDN in clear http, nor one off the list » ; « cuts an address it cannot read » ; « prod: everything goes to a dead proxy except the page hosts and the CDN list » ; « local: the trial's host and port only, the rest of the loopback fenced ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« reads a CDN of the list in GET, and cuts a POST to it »)

#### Scénario : la politique des pages s'applique pendant la vérification

- Étant donné une page servie sous la politique de T1
- Quand elle est vérifiée
- Alors un script en fichier tourne, un script en ligne est refusé comme chez un visiteur, et la capture est prise

Commit : `4014285`, `09b788c` — Test : [`apps/server/src/verify/page-policy.integration.test.ts`](apps/server/src/verify/page-policy.integration.test.ts) (« reads a policed page as a visitor: file script runs, inline script refused, capture taken ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« keeps a page policy refusal: a visitor meets it too »)

#### Scénario : une page qui ne charge pas, ou trop lente

- Étant donné une page qui ne répond pas `200`, une navigation qui échoue, ou une page qui ne répond jamais
- Quand elle est vérifiée
- Alors le rapport dit `load_failed` avec `PAGE_LOAD_FAILED`, sans le message du navigateur, ou `timed_out` avec ce qu'il a vu ; le navigateur est toujours fermé

Commit : `650aad7`, `4014285`, `5aa5932` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« reports load_failed with PAGE_LOAD_FAILED when the page does not answer 200 » ; « reports load_failed without the browser's message when navigation fails » ; « reports timed_out at the deadline, with what it saw, and closes the browser » ; « always closes the browser it launched ») ; [`apps/server/src/verify/run.integration.test.ts`](apps/server/src/verify/run.integration.test.ts) (« times out on a page that never answers, and leaves no browser behind »)

#### Scénario : des limites nommées

- Étant donné une page qui dépasse le nombre de requêtes, d'octets, d'erreurs, d'échecs, de caractères ou la taille de capture permis
- Quand elle est vérifiée
- Alors le surplus est coupé ou compté sans être rendu, les textes sont coupés, la capture est reprise en qualité 50 puis abandonnée avec une erreur nommée

Commit : `650aad7`, `4014285` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« VERIFY_MAX_REQUESTS: later requests are cut as budget » ; « VERIFY_MAX_BYTES: once the budget is spent, later requests are cut » ; « VERIFY_MAX_CONSOLE_ERRORS: the rest is counted, not returned » ; « VERIFY_MAX_FAILED_REQUESTS: the rest is counted, not returned » ; « VERIFY_MAX_TEXT_CHARS: every message and the title are cut » ; « VERIFY_MAX_SCREENSHOT_BYTES: retaken at quality 50, then dropped with a named error »)

#### Scénario : aucun lien d'entrée ni jeton ne sort

- Étant donné une page qui affiche dans sa console des adresses avec requête, l'adresse d'entrée de T2 ou un jeton `cdl1` ou `cds1`
- Quand elle est vérifiée
- Alors le rapport, les erreurs et le journal d'audit n'en gardent rien : requête et fragment retirés, adresse d'entrée et jetons remplacés

Commit : `650aad7`, `4014285`, `f615853` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« strips query and fragment from every address, in fields and in texts » ; « never carries an embed entry address nor a cdl1 or cds1 token, even printed by the page » ; « matches the output schema ») ; [`apps/server/src/verify/output.test.ts`](apps/server/src/verify/output.test.ts) (« keeps neither the entry path nor a token (${env.CANVAS_DROP_URL_MODE} mode) ») ; [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« never lets an entry address nor a cdl1 token out, errors and audit included »)

#### Scénario : la place de vérification

- Étant donné `CANVAS_DROP_VERIFY_CONCURRENCY` places
- Quand une vérification se termine, ou que Chromium ne démarre pas
- Alors la place reste prise jusqu'à la fermeture réelle du navigateur, et se libère même quand le lancement échoue, avec une erreur nommée

Commit : `6458ff3`, `2a1f7e6`, `5aa5932` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« keeps its slot until the browser is really closed, after the answer » ; « releases its slot even when the browser cannot start, with a named error ») ; [`apps/server/src/verify/runtime.test.ts`](apps/server/src/verify/runtime.test.ts) (« hands out VERIFY_CONCURRENCY slots, then none until one is released ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« hands back `closed`, settled only once the browser is really closed » ; « throws a named error when the browser cannot start, instead of blaming the page »)

#### Scénario : pourquoi Chromium n'a pas démarré

- Étant donné un Chromium qui ne démarre pas (bac à sable refusé, exécutable absent)
- Quand une personne appelle `verify_canvas`
- Alors elle reçoit `VERIFY_UNAVAILABLE: the verification browser could not start`, sans rien de plus ; le journal du serveur porte une ligne de niveau erreur avec le nom et le message de l'erreur de lancement, chemins de fichiers remplacés par `<path>`, coupés, sans la pile

Commit : `a4a734a` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« logs why the browser did not start, and answers only the generic error ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« keeps what the browser said as the cause of the launch error » ; « keeps the name and the message of the cause, nothing else » ; « hides file paths, Unix and Windows, but keeps a web address » ; « cuts a long message and a long name » ; « reads a cause that is not an Error, and no cause at all »)

#### Scénario : le démarrage

- Étant donné `CANVAS_DROP_VERIFY` à `off`, à `on`, ou à un autre mot
- Quand le serveur démarre
- Alors éteint, il n'installe rien et ne cherche pas Chromium ; allumé sans Chromium, ou avec un autre mot, il refuse de démarrer ; allumé en production, il exige le bac à sable de Chromium

Commit : `6458ff3`, `4014285` — Test : [`apps/server/src/verify/runtime.test.ts`](apps/server/src/verify/runtime.test.ts) (« installs nothing when off, and never looks for Chromium » ; « refuses to start when on without Chromium: an error is not hidden as a missing tool » ; « installs a runtime when on with Chromium, launching with the sandbox setting and the deadline ») ; [`packages/shared/src/config/verify-env.test.ts`](packages/shared/src/config/verify-env.test.ts) (« are off by default, with the named limits and no CDN » ; « turn on with CANVAS_DROP_VERIFY=on and refuse any other word » ; « refuses verify on without the Chromium sandbox, and accepts it with »)

#### Scénario : les réglages des limites et des CDN

- Étant donné des variables `CANVAS_DROP_VERIFY_*`
- Quand le serveur lit sa configuration
- Alors chaque limite se remplace par un entier positif, une valeur non positive est refusée, les CDN se lisent séparés par des espaces et une entrée qui n'est pas un hôte nu est refusée

Commit : `2484219`, `4014285` — Test : [`packages/shared/src/config/verify-env.test.ts`](packages/shared/src/config/verify-env.test.ts) (« keep the values of the spec » ; « let a variable override each limit, and refuse a non-positive one » ; « read the CDN hosts, space-separated » ; « refuse a CDN entry that is not a bare host »)

#### Scénario : un CDN que la politique des pages n'autorise pas

- Étant donné un hôte de `CANVAS_DROP_VERIFY_CDN_HOSTS` absent des sources `https://` de `CANVAS_DROP_PAGE_CSP`
- Quand le serveur démarre
- Alors il refuse de démarrer ; les hôtes de la politique de production passent

Commit : `4014285`, `49485ae`, `c7a867e` — Test : [`packages/shared/src/config/verify-env.test.ts`](packages/shared/src/config/verify-env.test.ts) (« names a host the policy does not allow » ; « refuses startup when a CDN host is not in CANVAS_DROP_PAGE_CSP » ; « accepts CDN hosts the policy allows » ; « accepts every CDN host of the production policy »)

### Fonctionnalité : `verify_canvas` ouvre une page privée avec les droits de l'appelant (VC2)

#### Scénario : intégration coupée, la page privée est refusée

- Étant donné une page restreinte, d'organisation, à mot de passe, à partage expiré ou à lien public hors service, et l'intégration de T2 coupée
- Quand un éditeur appelle `verify_canvas`
- Alors l'outil répond `PRIVATE_NEEDS_EMBED`

Commit : `2a1f7e6`, `4014285`, `09b788c`, `e22f60e` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« PRIVATE_NEEDS_EMBED with embedding off: restricted, organisation, password, expired share, public link off ») ; [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« still refuses a restricted page with PRIVATE_NEEDS_EMBED when embedding is off »)

#### Scénario : intégration allumée, la page s'ouvre par un lien fait pour l'appelant

- Étant donné une page restreinte et l'intégration de T2 allumée
- Quand son propriétaire appelle `verify_canvas`
- Alors la page s'ouvre avec ses droits par un lien d'entrée fait pour lui, ses écritures sont coupées et le stockage reste inchangé, et aucun lien d'entrée ne sort

Commit : `e22f60e`, `eaa7abc` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« VC2: with T2 embedding on, a non-public page is entered by a link made for the caller ») ; [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« opens the page with its owner's rights, cuts its writes, and leaks no entry link » ; « never lets a write with the caller's rights reach the page's storage »)

#### Scénario : l'entrée ne se voit pas dans le rapport

- Étant donné une page restreinte saine de plusieurs fichiers
- Quand elle est vérifiée par le lien d'entrée
- Alors le rapport dit `ok`, n'observe que la page où mène le `303`, chargée une seule fois, et la requête d'entrée ne compte pas dans le budget de la page

Commit : `eaa7abc` — Test : [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« reads a healthy restricted page with many files as ok: nothing of the entry comes out ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« observes the page the entry's 303 lands on, in one load, never reloading it » ; « the entry request does not count in the page's request budget »)

#### Scénario : une entrée refusée ou injoignable

- Étant donné une personne sans accès, une entrée refusée ou injoignable
- Quand `verify_canvas` est appelé
- Alors la personne sans accès lit le même refus qu'une page inconnue, sans rien ouvrir ; une entrée refusée ou injoignable rend `load_failed` avec `EMBED_ENTRY_FAILED`, sans le lien d'entrée ni le message de Playwright, et la page n'est pas ouverte ; une page qui échoue après une bonne entrée rend `PAGE_LOAD_FAILED`

Commit : `e22f60e`, `eaa7abc` — Test : [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« refuses a person without access exactly like an unknown page, opening nothing » ; « reports a refused entry as EMBED_ENTRY_FAILED, without the entry link ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« a refused entry is load_failed, EMBED_ENTRY_FAILED, and the page is not opened » ; « an entry that cannot be reached is EMBED_ENTRY_FAILED too, with no Playwright message » ; « a page that fails after a good entry is PAGE_LOAD_FAILED, not EMBED_ENTRY_FAILED »)

#### Scénario : ni lien ni jeton dans le journal du serveur

- Étant donné une vérification par lien d'entrée, acceptée ou refusée
- Quand le serveur écrit son journal
- Alors il n'y écrit ni le lien ni un jeton de session

Commit : `eaa7abc` — Test : [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« writes no link nor session token in the server log, entry refused or not »)

#### Scénario : l'entrée a son propre budget et reste gardée

- Étant donné une entrée qui fait des requêtes, une entrée qui mène ailleurs que la page, et la page d'une entrée refusée qui écrit
- Quand la vérification passe
- Alors l'entrée a son propre budget de requêtes ; une entrée qui mène ailleurs ne rend ni titre ni capture ; l'écriture de la page d'erreur est coupée, répondue `204` et pas relevée

Commit : `3f651e8` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« m1: the entry has its own request budget too, apart from the page's » ; « m2: an entry that lands elsewhere than the page returns neither its title nor a capture » ; « m3: a refused entry's page that writes is cut, answered 204, and not reported »)

#### Scénario : une entrée injoignable garde sa capture

- Étant donné une entrée sur un port fermé
- Quand la vérification passe
- Alors le rapport dit `load_failed` avec `EMBED_ENTRY_FAILED` et joint la capture de ce qui s'affiche, sans `OFF_PAGE`

Commit : `b1a0144` — Test : [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« I3: an entry that cannot be reached is load_failed with a capture, not OFF_PAGE »)

### Fonctionnalité : `verify_canvas` joue des gestes avant la capture (V2)

#### Scénario : des gestes joués dans l'ordre

- Étant donné une page minuteur
- Quand l'appelant demande : cliquer « Démarrer », lire, attendre 2 s, lire
- Alors chaque geste rend `ok`, les deux lectures rendent deux textes différents, et la capture vient après le dernier geste

Commit : `3f651e8` — Test : [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« Minuteur: click Démarrer, read, wait 2 s, read gives two different texts, every gesture ok ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« plays the gestures in order after the load, then takes the capture ») ; [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« hands the gestures to the browser and returns their results »)

#### Scénario : sans gestes, comme avant

- Étant donné un appel sans `steps`
- Quand la page est vérifiée
- Alors la réponse n'a pas de champ `steps`

Commit : `3f651e8` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« without steps, the answer has no steps field, as before V2 ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« without gestures, the report has no steps, as before »)

#### Scénario : des gestes refusés avant d'ouvrir le navigateur

- Étant donné un sélecteur CSS, une touche hors liste, trop de gestes, une attente trop longue ou un texte à remplir trop long
- Quand l'outil est appelé
- Alors il refuse avant d'ouvrir le navigateur

Commit : `dbdb42f`, `3f651e8` — Test : [`apps/server/src/mcp/verify-tool.test.ts`](apps/server/src/mcp/verify-tool.test.ts) (« refuses, before opening the browser: a CSS selector, a key off the list, too many gestures, a wait too long, a fill too long »)

#### Scénario : des plafonds nommés qui s'emboîtent

- Étant donné les variables des plafonds des gestes
- Quand le serveur lit sa configuration
- Alors les valeurs par défaut sont 20 gestes, 2 s pour trouver une cible, 5 s par attente, 10 s pour tous les gestes ; des plafonds qui ne s'emboîtent pas font refuser le démarrage

Commit : `dbdb42f` — Test : [`packages/shared/src/config/verify-env.test.ts`](packages/shared/src/config/verify-env.test.ts) (« keep the gesture caps of V2: 20 gestures, 2 s to find a target, a 5 s wait, 10 s in all » ; « refuse gesture caps that do not fit: all gestures past the call, a wait past all gestures »)

#### Scénario : une cible absente, figée ou qui refuse le geste

- Étant donné un geste dont la cible manque, ne prend jamais le clic, refuse le geste (un remplissage sur un bouton), ou des gestes qui dépassent leur temps
- Quand les gestes sont joués
- Alors ce geste rend `target_not_found` ou `timed_out`, les suivants `skipped`, et le rapport revient quand même ; une touche ou une molette qui échoue rend un statut de geste et garde titre et capture

Commit : `3f651e8`, `b1a0144` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« a missing target: target_not_found, the next gestures skipped, a report all the same » ; « a target that never takes the click: timed_out, the rest skipped » ; « gestures past their own time cap: timed_out, the rest skipped » ; « m1: an element that refuses the gesture at once reads target_not_found » ; « m6: a press or a scroll that throws gives a gesture status, and keeps title and capture ») ; [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« Cible absente: target_not_found, the next gestures skipped, a report all the same ») ; [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« m1: a fill on something that is not a field reads target_not_found, at once »)

#### Scénario : la première cible visible

- Étant donné un élément caché du même texte placé avant la cible visible
- Quand un geste vise ce texte
- Alors c'est la cible visible qui est prise

Commit : `b1a0144` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« I2: a target is the first VISIBLE match ») ; [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« I2: a visible target is found past a hidden element of the same text »)

#### Scénario : une lecture est une donnée non fiable

- Étant donné une page qui affiche un ordre adressé au modèle
- Quand un geste `read` le lit
- Alors le texte revient nettoyé, coupé, marqué `untrusted`, sans autre effet

Commit : `3f651e8` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« a read is scrubbed, capped, and marked untrusted ») ; [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« Texte piégé: the order shown comes back as read text, marked untrusted, with no other effect »)

#### Scénario : un geste qui fait écrire la page

- Étant donné une case à cocher qui enregistre par une écriture
- Quand un geste la coche
- Alors la case est cochée à l'écran, l'écriture est coupée, répondue `204` et comptée dans `blocked`, stockage et versions restent inchangés

Commit : `3f651e8` — Test : [`apps/server/src/mcp/verify-private.integration.test.ts`](apps/server/src/mcp/verify-private.integration.test.ts) (« Suivi: the box is ticked on screen, the write is cut, storage and versions unchanged ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« a gesture that makes the page write: cut, answered 204, counted in blocked »)

#### Scénario : une page qui ne charge pas ne joue rien

- Étant donné une page qui ne répond pas `200`
- Quand des gestes sont demandés
- Alors aucun n'est joué, tous restent `skipped`

Commit : `3f651e8` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« a page that did not load plays no gesture »)

#### Scénario : un geste qui mène hors de la page est coupé

- Étant donné une page en mode `path` qui a des liens vers une autre page, le tableau de bord et un autre hôte
- Quand un geste clique l'un d'eux
- Alors la navigation est coupée, la page reste en place, le geste porte `navigationBlocked` et `blocked` compte une `navigation` ; un lien sous le chemin de la page passe

Commit : `b1a0144` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« I1: in path mode, a gesture that navigates out of the page's path is cut and marked » ; « I1: a navigation under the page's own path goes through, unmarked ») ; [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« I1, m2: a click that leads to %s is cut; the page stays, the gesture says so » ; « I1: a click that stays under the page's path goes through »)

#### Scénario : un geste qui quitte la page sans requête est signalé

- Étant donné une page avec un lien vers `about:blank` et un bouton `history.back()` qui ramène à la première adresse
- Quand un geste clique l'un d'eux
- Alors le geste porte `leftPage`, les gestes suivants sont `skipped`, et le rapport ne rend ni titre ni capture (`OFF_PAGE`), même quand c'est le dernier geste

Commit : `5208643` — Test : [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« n1: a gesture that leaves the page through %s is marked, and nothing of the blank page is shown ») ; [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« n1: a gesture that leaves the page without a request is marked; nothing after it is shown » ; « n1: the last gesture that leaves the page is marked too »)

#### Scénario : en mode `subdomain`, un geste vers un chemin de plateforme est coupé

- Étant donné une page en mode `subdomain`, dont l'hôte répond lui-même à ses chemins de plateforme (`/auth/login` et `/auth/accounts` par une redirection vers l'hôte de base, `/api/me` ou `/mcp` en `404`)
- Quand un geste mène à l'un de ces chemins, écrit en clair ou encodé (`/auth/%6Cogin`), ou à un chemin qui ne se décode pas
- Alors la navigation est coupée et le geste porte `navigationBlocked` ; un chemin de la page hors de la plateforme (`/docs/help.html`) passe

Commit : `09db7c3`, `73bb87a` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« n2: in subdomain mode, a gesture to a platform path of the page host is cut, encoded or not » ; « n2: in subdomain mode, the page's own paths stay inside it »)

#### Scénario : un téléchargement est refusé

- Étant donné un lien de téléchargement
- Quand un geste le clique
- Alors le téléchargement est refusé et `blocked` le compte, raison `download`

Commit : `b1a0144` — Test : [`apps/server/src/verify/run.test.ts`](apps/server/src/verify/run.test.ts) (« m3: a download is refused and reported ») ; [`apps/server/src/verify/steps.integration.test.ts`](apps/server/src/verify/steps.integration.test.ts) (« m3: a download a gesture starts is refused and reported »)

### Fonctionnalité : une page publiée s'affiche dans une MCP App de l'hôte

#### Scénario : les outils qui montrent une page désignent la coquille

- Étant donné le serveur MCP de canvas-drop
- Quand l'hôte liste les outils
- Alors `deploy_canvas`, `finalize_deploy`, `publish_changes` et `publish_draft` portent `_meta.ui.resourceUri` = `ui://canvas-drop/page-v1.html`, et `get_canvas` aussi, depuis la décision du 23/12 (revue à 14:47) : lire une page à soi ou partagée avec soi l'ouvre dans le panneau

Commit : `0ebe20b73`, `3c49020e3` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« attaches the shell to every tool that publishes a page » ; « gives get_canvas the shell: reading a page of one's own or shared with one opens the pane »)

#### Scénario : le résultat dit quelle page montrer

- Étant donné une page publiée
- Quand l'appelant la publie (`deploy_canvas`, `finalize_deploy`, `publish_changes`, `publish_draft`)
- Alors `structuredContent` porte `slug` et `url`, l'adresse publique de la page, et `pageAccess`, en plus du résultat habituel, et le texte JSON du résultat reste identique à `structuredContent`

Commit : `0ebe20b73`, `3c49020e3` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« deploy_canvas carries slug and url in structuredContent » ; « publish_changes and publish_draft carry slug and url too » ; « finalize_deploy carries slug and url too »)

#### Scénario : le résultat dit à qui est la page

- Étant donné une page dont l'appelant est propriétaire, ou éditeur par un partage
- Quand il la lit par `get_canvas` (vue complète ou brève) ou la publie
- Alors `structuredContent.pageAccess` vaut `owner` pour sa page, `shared` pour une page partagée avec lui ; une page sur laquelle il n'a aucun rôle reste « canvas not found », sans `structuredContent`. L'hôte LibreChat de Snotra n'ouvre l'App seule que pour `owner` ou `shared`

Commit : `3c49020e3` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« get_canvas says whose page it shows: owner, or shared for a page shared with the caller » ; « publish_changes and publish_draft carry slug and url too »)

#### Scénario : un client qui valide la sortie accepte le résultat d'une page

- Étant donné un client MCP qui liste les outils avant de les appeler, et valide donc `structuredContent` contre le schéma de sortie de chaque outil
- Quand il publie une page par `publish_changes`, dont le schéma de sortie est fermé
- Alors le résultat passe la validation : le schéma nomme `pageAccess`, et aucune erreur ne suit une publication faite

Commit : `dbbcd96a8` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« a client that lists the tools first accepts every page result against its output schema »)

#### Scénario : la coquille déclare où elle encadre et demande le panneau

- Étant donné une instance en mode `subdomain` ou `path`
- Quand l'hôte liste puis lit `ui://canvas-drop/page-v1.html`
- Alors la ressource et son contenu portent `text/html;profile=mcp-app` et le même `_meta.ui` : `csp.frameDomains` déduit de l'hôte des pages (`https://*.<hôte de base>`, ou l'origine de base en mode `path`) et `preferredDisplayMode: "fullscreen"` ; le HTML n'appelle aucun script extérieur

Commit : `0ebe20b73` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« derives frameDomains from the page host setting, never a fixed host » ; « lists the shell with its mime type and _meta.ui, and serves the same _meta on read » ; « inlines the shell script in the shell page, with no outside script »)

#### Scénario : un lien neuf à chaque lecture, pour qui peut voir la page

- Étant donné une page privée, sa propriétaire, une personne qui peut la voir et une autre qui ne le peut pas
- Quand l'hôte lit `canvas-embed://<slug>` au nom de chacune
- Alors la propriétaire et la personne qui peut voir reçoivent en `contents[0].text` (`text/plain`) un lien d'entrée signé à leur nom, neuf à chaque lecture et inscrit au journal ; l'autre reçoit `canvas not found`, comme pour un slug inconnu ; une page sans version en ligne rend `NOT_PUBLISHED`, l'intégration coupée `EMBED_DISABLED` ; le modèle n'est jamais listé

Commit : `0ebe20b73` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« offers canvas-embed://{slug} as a template, never as a listed resource » ; « reads a fresh single-use entry link for the caller on every read » ; « serves a person who can only view the page » ; « refuses alike a page the caller cannot open and an unknown slug » ; « refuses a page with no live version » ; « refuses while the integration is off »)

#### Scénario : le lien lu ouvre la page une fois

- Étant donné un lien lu sur `canvas-embed://<slug>`
- Quand le cadre l'ouvre deux fois
- Alors la première ouverture pose le cookie de cadre `SameSite=None; Secure; Partitioned` et répond `303` vers la page ; la seconde est refusée (`401`)

Commit : `0ebe20b73` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« the read link opens the page once through the entry route, then is refused »)

#### Scénario : la coquille encadre la page ou dit pourquoi elle ne peut pas

- Étant donné la coquille chargée par l'hôte
- Quand elle reçoit le résultat d'un outil
- Alors elle fait la poignée de main MCP Apps, lit `canvas-embed://<slug>` et encadre l'adresse rendue ; sinon elle dit en clair que la page n'est pas publiée, qu'on ne peut pas l'ouvrir, que l'instance ne le permet pas, ou l'erreur de l'outil ; elle n'écoute que son hôte, refuse un slug invalide et une adresse qui n'est pas `http(s)`

Commit : `0ebe20b73` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« opens with ui/initialize, then announces initialized and its size » ; « reads canvas-embed://{slug} from a tool result and frames the link » ; « says in words why a page cannot be shown » ; « shows the tool's own error and reads nothing when the tool failed » ; « reads nothing for a result without a valid slug, and never a link that is not http(s) » ; « ignores messages from any window but its host » ; « answers the host's ping and teardown »)

#### Scénario : une page brouillon s'ouvre sur un message clair, sans erreur de l'hôte

- Étant donné une page sans version publiée, et un hôte qui ne transmet pas le texte d'un refus (LibreChat répond 500 et jette le corps)
- Quand la coquille reçoit le résultat de `get_canvas` de cette page, qui porte `currentVersion: null`
- Alors elle dit que la page n'est pas encore publiée, et ne lit pas `canvas-embed://<slug>`

Commit : `1b6182b57`, `f7b7aaf0f` — Test : [`apps/server/src/mcp/page-app.test.ts`](apps/server/src/mcp/page-app.test.ts) (« says a page with no live version is not published yet, and reads nothing » ; « keeps the draft message when an earlier read answers late » ; « get_canvas of a page with no live version says so in structuredContent, for the shell », test de contrat qui passait déjà avant le correctif)

#### Scénario : l'origine du bac à sable n'obtient rien de l'API des pages

- Étant donné une personne entrée dans la page par un lien d'intégration (cookie de cadre posé)
- Quand l'origine du bac à sable de l'app appelle l'API de la page, avec ce cookie, ou en demande l'accès (`OPTIONS`)
- Alors l'appel est refusé (`403 CROSS_CANVAS_FORBIDDEN`) et aucune réponse ne porte `Access-Control-Allow-Origin`

Commit : `0ebe20b73` (test seul : le code de l'origine refusait déjà, vu rouge par une mutation témoin qui laissait passer cette origine) — Test : [`apps/server/src/embed/embed-app.test.ts`](apps/server/src/embed/embed-app.test.ts) (« gives the page app's sandbox origin nothing from the page API, frame session or not »)

#### Scénario : dans LibreChat, le lien d'une page rouvre l'App dans le panneau

- Étant donné LibreChat en prod, avec son bac à sable dédié à canvas-drop, et une nouvelle conversation
- Quand on demande une page privée à l'agent, puis qu'on clique sur le lien de la page dans sa réponse
- Alors l'App s'affiche avec la page visible, et le clic sur le lien la rouvre dans le panneau, pas dans un onglet ; l'icône « Ouvrir dans un onglet » placée après le lien ouvre toujours un onglet ; le parcours vaut dans Firefox et dans l'application Safari du Dock (une page privée encadrée par une autre origine, le cas où Safari bloque les cookies tiers)

Commit : `0ebe20b73` — Test : aucun automate ; joué à la main en navigateur, dans Firefox et dans l'application Safari du Dock (le côté LibreChat, `CanvasPageLink` et `useRegisterAppPage`, a ses tests dans le fork LibreChat)

### Fonctionnalité : chaque outil MCP déclare ses annotations

Spec : [MCP 2025-11-25, Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
et son schéma `ToolAnnotations`. Décision d'Yvonnick du 24/12 : l'hôte LibreChat choisira sa
carte d'accord par défaut d'après ces annotations.

#### Scénario : l'hôte lit des indices explicites sur chaque outil

- Étant donné le serveur MCP de canvas-drop, intégration allumée
- Quand l'hôte liste les outils
- Alors chaque outil porte `annotations.title`, `readOnlyHint` et `openWorldHint` explicites, et chaque outil qui écrit (`readOnlyHint: false`) porte aussi `destructiveHint` et `idempotentHint` ; `verify_canvas`, inscrit seulement quand il est allumé, porte les siens dans sa table

Commit : `f506f42` — Test : [`apps/server/src/mcp/tool-annotations.test.ts`](apps/server/src/mcp/tool-annotations.test.ts) (« lists every exposed tool with its explicit hints and a title » ; « declares every tool's hints explicitly, verify_canvas included »)

#### Scénario : les indices suivent ce que fait l'outil

- Étant donné les outils qui suppriment, restaurent, ajoutent ou ouvrent l'accès
- Quand l'hôte lit leurs annotations
- Alors `delete_canvas` est destructif et idempotent, `unpublish_canvas` destructif, `get_canvas`, `verify_canvas` et `create_embed_link` en lecture seule ; `create_canvas` ajoute seulement et n'est pas idempotent ; `unarchive_canvas` reste destructif comme dans l'amont, car il remet un lien en ligne (monde ouvert) ; `update_canvas` n'est pas idempotent (un mot de passe se hache à nouveau) ; `grant_access` est destructif (il peut abaisser un éditeur en lecteur), non idempotent et en monde ouvert (courriel) ; `regenerate_deploy_key` est destructif et non idempotent

Commit : `f506f42` — Test : [`apps/server/src/mcp/tool-annotations.test.ts`](apps/server/src/mcp/tool-annotations.test.ts) (« marks the witness tools by what their handler does »)

#### Scénario : jamais moins prudent que l'amont

- Étant donné les annotations que l'amont écrit dans `tool-descriptors.ts`
- Quand le fork les remplace par sa table
- Alors aucun des 65 outils ne passe en lecture seule si l'amont ne l'y met pas, et `destructiveHint` comme `openWorldHint` restent vrais partout où l'amont les a vrais, sauf les exceptions nommées avec leur raison (aujourd'hui `remove_canvas_alias`, monde fermé : il retire un lien et n'écrit à personne)

Commit : `f506f42` — Test : [`apps/server/src/mcp/tool-annotations.upstream.test.ts`](apps/server/src/mcp/tool-annotations.upstream.test.ts) (« is at least as cautious as upstream on every tool, but for the named exceptions » ; « keeps each named exception a real one »)

### Fonctionnalité : la documentation du fork

#### Scénario : reprendre le fork sans la conversation

- Étant donné quelqu'un qui reprend la branche `snotra`
- Quand il ouvre `SNOTRA.md`
- Alors il y trouve le contrat de `create_embed_link`, de l'app des pages et de `verify_canvas`, les variables, le geste de prod de l'app des pages, les limites assumées, les tests et les points de branchement dans les fichiers de l'origine

Commit : `2fafe2c`, `1ec2272`, `1883b2e`, `5be44f1`, `0ebe20b73`, `f506f42` — Test : aucun

### Fonctionnalité : ce fichier reste juste

#### Scénario : un push dont UPSTREAM.md oublie un commit

- Étant donné un commit ajouté absent de la liste ou de la QA, ou une ligne qui cite autre chose qu'un ajout
- Quand le fork est poussé vers `snotra`, depuis une branche, `HEAD` ou un hash
- Alors le `pre-push` refuse et nomme chaque faute ; un fichier juste passe

Commit : `a5d09cd`, `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« names an added commit the file forgets » ; « checks a push to snotra whatever the local ref (HEAD, a sha) » ; « names an added commit missing from the list and from the QA » ; « names a hash of the list or the QA that is not an added commit » ; « accepts a pushed commit whose UPSTREAM.md matches its added commits » ; « leaves out a commit that only touches UPSTREAM.md »)

#### Scénario : un fichier absent, vide, ou sans ajout

- Étant donné un commit poussé du fork sans `UPSTREAM.md`, avec un fichier vide, ou dont les seuls commits depuis la base ne touchent que `UPSTREAM.md`
- Quand le fork est poussé
- Alors le `pre-push` refuse, chaque fois par une phrase, sans pile d'appels

Commit : `a5d09cd`, `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« refuses a fork commit without UPSTREAM.md, in one sentence » ; « refuses an empty UPSTREAM.md with a sentence, not a stack » ; « refuses zero added commits, on a real history » ; « refuses zero added commits »)

#### Scénario : une base qui ne dit pas d'où on est parti

- Étant donné une base prise dans le fork (même quand `origin/main` contient le fork), une base qui n'est pas un ancêtre du commit poussé, une base absente de `origin/main`, ou `origin/main` absent en local
- Quand le fork est poussé
- Alors le `pre-push` refuse en nommant la base ; sans `origin/main`, il dit de lancer `git fetch origin`

Commit : `a5d09cd`, `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« refuses a base taken in the fork, even once origin/main holds the fork » ; « refuses a base that is not an ancestor of the pushed commit » ; « refuses a base that is not a commit of the upstream main » ; « refuses when the upstream ref is missing, and says to fetch it »)

#### Scénario : un rebase, ou le fork poussé vers `main`

- Étant donné une branche `snotra` refaite sans le premier commit du fork (un rebase), ou un commit du fork poussé vers `main`
- Quand elle est poussée
- Alors le `pre-push` refuse : rebase interdit, fusionner ; le fork ne va pas sur `main` ; une autre branche n'est pas protégée du rebase

Commit : `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« refuses a push to snotra that does not hold the fork's first commit (a rebase) » ; « refuses a fork commit pushed to main »)

#### Scénario : une adaptation cachée dans une fusion

- Étant donné une fusion qui change un fichier où elle n'avait pas de conflit
- Quand le fork est poussé
- Alors le `pre-push` refuse en nommant la fusion et le fichier ; une fusion qui ne fait que résoudre ses conflits passe

Commit : `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« refuses a merge that changes a file it had no conflict in » ; « accepts a merge that only resolves its conflicts »)

#### Scénario : le contrôle lit ce qui est poussé

- Étant donné un push qui supprime une branche, un commit de l'origine poussé vers `main`, ou un commit dont l'arbre de travail diffère
- Quand le `pre-push` tourne
- Alors la suppression et le commit de l'origine ne sont pas contrôlés, et le fichier lu est celui du commit poussé, pas celui du disque

Commit : `a5d09cd`, `80789b0` — Test : [`scripts/snotra-upstream.test.mjs`](scripts/snotra-upstream.test.mjs) (« ignores a deletion and an upstream commit pushed to main » ; « keeps the local commit of each pushed ref and ignores deletions » ; « reads the pushed commit, not the working tree »)

#### Scénario : la sortie du push ne garde que le contrôle

- Étant donné le `pre-push`, qui joue les tests du contrôle avant le contrôle
- Quand ces tests fusionnent dans leurs dépôts jetables
- Alors les messages de git n'apparaissent pas dans la sortie du push

Commit : `5942577` — Test : aucun (mesuré à la main : `grep -c "Automatic merge"` sur la sortie du crochet rend 0)

#### Scénario : le crochet se branche seul

- Étant donné un clone du fork
- Quand on lance `pnpm install`
- Alors le script `prepare` pose `core.hooksPath .githooks` ; sans dépôt git (construction Docker), il le dit et réussit ; si git refuse, l'installation échoue

Commit : `bc4ae71` — Test : [`scripts/install-snotra-hooks.test.mjs`](scripts/install-snotra-hooks.test.mjs) (« is the root package's prepare script » ; « points git at .githooks in a git checkout » ; « says so and succeeds where there is no git checkout (a Docker build) » ; « fails, without hiding it, when git refuses the setting »)

### Fonctionnalité : l'image Docker de la branche `snotra`

#### Scénario : un push publie une étiquette neuve

- Étant donné un push sur la branche `snotra`
- Quand le workflow « Snotra image » tourne
- Alors l'image `ghcr.io/frinyvonnick/canvas-drop:snotra-<12 caractères du sha>` est publiée, construite depuis le `Dockerfile`

Commit : `31808df` — Test : aucun (seule preuve : l'exécution sur GitHub)

#### Scénario : l'image contient Chromium

- Étant donné le workflow, qui construit avec `SCREENSHOTS` à `1` comme la production
- Quand l'image vient d'être publiée
- Alors le workflow lance l'image et vérifie que le Chromium de Playwright y est, comme `verify_canvas` au démarrage ; s'il manque, le workflow échoue

Commit : `31808df` — Test : étape « Inspect image » de [`.github/workflows/snotra-image.yml`](.github/workflows/snotra-image.yml) (sur GitHub seulement)

#### Scénario : une étiquette ne se réécrit jamais

- Étant donné une étiquette déjà publiée pour ce commit
- Quand le workflow tourne à nouveau
- Alors il échoue avant de construire, et l'étiquette reste celle d'avant

Commit : `31808df` — Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« the tag exists »)

#### Scénario : une erreur de lecture du registre arrête le workflow

- Étant donné un registre qui ne répond pas clairement que l'étiquette est absente (réseau, limite de débit, accès refusé alors que l'API GitHub ne répond pas 404 pour le paquet, ou `docker` ou `gh` absent)
- Quand le workflow vérifie l'étiquette avant de construire
- Alors il échoue en citant la première ligne de l'erreur, sans construire ni publier

Commit : `31808df`, `e7f2c52` — Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« docker is absent » ; « another thing is not found » ; « 403 then API 200 » ; « 403 and gh is absent » ; « 403 only inside the tag, on a 500 » ; « a second output line reads as a workflow command » ; « network error »), qui joue l'étape lue dans le workflow avec de faux `docker` et `gh`

#### Scénario : /healthz dit quel commit est servi

- Étant donné une image construite avec `--build-arg BUILD_COMMIT=<sha>`, comme le fait le workflow, sans variable `BUILD_COMMIT` posée à l'exécution
- Quand on lit `/healthz` sur un conteneur de cette image, même quand la base ne répond pas (503)
- Alors la réponse porte `commit` à ce sha ; construite sans `BUILD_COMMIT`, ou avec une valeur qui n'est pas un sha complet de 40 caractères hexadécimaux, elle porte `commit: null`, jamais un commit inventé

Commit : `94a543b`, `e7bcaa3` — Test : côté serveur seulement, [`apps/server/src/app.test.ts`](apps/server/src/app.test.ts) (« GET /healthz reports the build commit when BUILD_COMMIT is set » ; « GET /healthz reports commit: null when the build commit is unknown » ; « GET /healthz keeps the build commit when the DB ping fails ») ; chaîne workflow → `Dockerfile` : aucun test (seule preuve : l'exécution sur GitHub)

#### Scénario : l'image publiée porte le commit construit

- Étant donné le workflow, qui passe `BUILD_COMMIT` à la construction
- Quand l'image vient d'être publiée
- Alors le workflow lit `BUILD_COMMIT` dans l'image désignée par son digest ; s'il diffère du commit construit, le workflow échoue

Commit : `e7bcaa3` — Test : étape « Inspect image » de [`.github/workflows/snotra-image.yml`](.github/workflows/snotra-image.yml) (sur GitHub seulement)

#### Scénario : une image publiée part en production

- Étant donné une image que le workflow vient de construire et de vérifier, et aucun commit poussé qui porte la ligne `Snotra-Deploy: manual`
- Quand le job « Bump Snotra » tourne
- Alors la branche `main` de Snotra reçoit un seul commit du robot, qui ne change que la ligne `FROM ghcr.io/frinyvonnick/canvas-drop:` de `canvas-drop/Dockerfile`, après que les tests de Snotra qui gardent cette ligne sont passés ; un `main` qui a avancé entre-temps fait reprendre depuis le nouveau `main`

Commit : `f159a19` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« canvas-drop: the FROM line, not the comment » ; « a push refused by a newer main starts again from it » ; « a tag already on main is not committed again »), qui joue le script contre un faux Snotra local ; le branchement dans le workflow et la clé de déploiement : aucun test (seule preuve : l'exécution sur GitHub)

#### Scénario : la production ne recule jamais et un refus laisse Snotra intact

- Étant donné une étiquette hors format, qui nomme un autre commit que celui construit, un commit qui n'est pas après celui que Snotra sert, ou des tests de Snotra rouges
- Quand le job « Bump Snotra » tourne
- Alors il échoue sans rien pousser, et `main` de Snotra garde l'étiquette d'avant

Commit : `f159a19` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a moving tag is refused » ; « a tag that names another commit is refused » ; « a build on another history is refused » ; « an older build never takes production back » ; « red Snotra tests leave main unchanged » ; « a push refused every time fails after the attempts »)

#### Scénario : le job attend que la production serve le commit

- Étant donné le commit poussé sur `main` de Snotra, que Coolify redéploie
- Quand le job lit `/healthz` de la production
- Alors il passe quand le champ `commit` vaut le sha complet construit, et échoue à l'échéance sinon ; une réponse illisible ou un sha court ne valent jamais succès, et rien de la réponse n'est recopié

Commit : `f159a19` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« canvas-drop: /healthz serves the full commit » ; « canvas-drop: a short commit is not proof » ; « an unreadable answer is never success, nor echoed »)

#### Scénario : un changement à faire à la main dans Snotra se signale

- Étant donné un commit poussé dont le message porte, seule sur sa ligne, `Snotra-Deploy: manual`
- Quand le job « Bump Snotra » tourne
- Alors il ne touche pas à Snotra ; la même phrase au milieu d'une ligne ne compte pas

Commit : `f159a19` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a commit with the manual line skips » ; « a commit without it does not »)
