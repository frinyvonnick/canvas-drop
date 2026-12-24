# Branche `snotra` du fork canvas-drop

Cette branche porte le patch de Snotra au-dessus de canvas-drop. Ce fichier dit comment il
marche : contrats, variables, limites, tests, points de branchement. D'où la branche part, la
liste de ses commits ajoutés et ce que chacun change, scénario par scénario, sont dans
[`UPSTREAM.md`](UPSTREAM.md), seule liste des ajouts du fork.

Le patch sert trois tranches de la spec `docs/reference/spec-canvas-panneau-librechat.md` du
dépôt Snotra (T1 : la politique des pages ; T2 : le lien d'intégration ; VC1 : l'outil
`verify_canvas`), puis VC2 et V2 de la spec des agents spécialisés
(`docs/reference/spec-agents-specialises-librechat.md`), puis l'app des pages : la page
publiée montrée dans une MCP App de LibreChat (voie A de l'étude du 23/12, essai local du
même jour).

Le code neuf vit dans :

- T1 et T2 : `apps/server/src/embed/`, `apps/server/src/mcp/embed-tool.ts`,
  `packages/shared/src/config/embed-env.ts` ;
- VC1 : `apps/server/src/verify/`, `apps/server/src/mcp/verify-tool.ts`,
  `apps/server/src/mcp/verify-descriptor.ts`, `packages/shared/src/config/verify-env.ts` ;
- l'app des pages : `apps/server/src/mcp/page-app.ts`.

Les fichiers de l'amont ne reçoivent que des lignes d'inscription, marquées `fork (snotra)`
(T1, T2, app des pages), `fork (snotra) VC1` ou `fork (snotra) VC2`.

## Le contrat de `create_embed_link`

Le lot LibreChat s'appuie sur ce contrat. Il ne change pas sans mise à jour de ce fichier.

### Appel

- Outil MCP `create_embed_link`, sur le serveur MCP de canvas-drop (`/mcp`), par la connexion
  OAuth de la personne. LibreChat le nomme `create_embed_link_mcp_canvas-drop`.
- Métadonnée `_meta.ui.visibility = ["app"]` : LibreChat le cache au modèle.
- Annotations : `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.

### Entrée

```json
{ "id": "<identifiant de la page>" }
```

`id` est l'identifiant de la page, pas son slug. C'est l'`id` des arguments des outils qui
publient, et celui que rend `create_canvas`.

### Sortie en cas de succès

Le même objet, en texte JSON dans `content[0].text` et dans `structuredContent` :

```json
{
  "embedUrl": "https://<slug>.<hôte de base>/.well-known/canvas-drop/embed?t=cdl1.<charge>.<signature>",
  "expiresAt": "2026-12-15T08:02:00.000Z"
}
```

- `embedUrl` : l'adresse à ouvrir dans le cadre. Toujours `https://`, sur l'hôte de la page,
  chemin exact `/.well-known/canvas-drop/embed`, un seul paramètre `t`. Le jeton est en
  base64url avec des points : il ne demande aucun encodage.
- `expiresAt` : l'heure ISO 8601 après laquelle le lien est refusé. Deux minutes après l'appel
  par défaut (`CANVAS_DROP_EMBED_LINK_TTL_SECONDS`).
- Le lien sert **une seule fois**. Il ne s'affiche jamais à une personne ni au modèle, et ne
  s'enregistre pas dans la conversation. Pour rouvrir la page, LibreChat rappelle l'outil.

### Refus

`isError: true`, avec ce texte exact dans `content[0].text` :

| Texte | Cas |
|---|---|
| `canvas not found` | page inconnue, page que la personne ne peut pas ouvrir, page archivée, désactivée ou supprimée. Les cas ne se distinguent pas |
| `NOT_PUBLISHED: this canvas has no live version` | page sans version en ligne |
| `EMBED_DISABLED: embedding is not configured on this instance` | `CANVAS_DROP_EMBED_SECRET` ou `CANVAS_DROP_EMBED_FRAME_ANCESTORS` absent |

Une entrée sans `id` est refusée par le SDK MCP avant l'outil.

### Droits

Ceux de la personne, sans plus : le droit de voir la page, décidé par la décision d'accès
habituelle (`decideAccessFor`). Dans la table des rôles, l'outil porte `any`, car cette table ne
connaît que les rôles de gestion. Chaque appel réussi s'écrit au journal d'audit, action
`embed_link_create`.

## Ce qui se passe à l'ouverture du lien

`GET /.well-known/canvas-drop/embed?t=<jeton>` sur l'hôte de la page :

1. vérifie le jeton : préfixe `cdl1`, signature, expiration, page égale à celle de l'hôte ;
2. vérifie la personne : compte existant, non bloqué, adresse toujours admise ;
3. brûle le nonce ;
4. pose le cookie `__Secure-cd_embed_<id de la page>` : `Secure`, `HttpOnly`, `SameSite=None`,
   `Partitioned`, `Domain=.<hôte de base>`, `Path=/`, `Max-Age=1800` ;
5. répond `303` vers `/`, avec `Cache-Control: no-store` et `Referrer-Policy: no-referrer`.

Tout échec rend la même page courte, en `401`, sans la cause.

Ensuite, chaque requête du cadre vers la page ou vers son API (`/v1/c/<slug>/*`) qui porte ce
cookie agit au nom de la personne. Un cookie de session normal garde la priorité. Le tableau de
bord, l'API de gestion et `/mcp` ignorent ce cookie.

Une réponse servie avec une session de cadre valide reçoit la politique des pages. Seule sa
directive `frame-ancestors` change : `'self' <hôte de base>` suivi des origines de
`CANVAS_DROP_EMBED_FRAME_ANCESTORS`.

## Le contrat de l'app des pages (MCP App)

L'hôte (LibreChat) montre une page publiée dans une MCP App, sans passer par le modèle. Le
lot LibreChat s'appuie sur ce contrat. Il ne change pas sans mise à jour de ce fichier.

### Les outils qui montrent une page

`deploy_canvas`, `finalize_deploy`, `publish_changes` et `publish_draft` portent
`_meta.ui.resourceUri = "ui://canvas-drop/page-v1.html"`. `get_canvas` ne la porte pas : lire
une page n'ouvre pas le panneau, seule une publication l'ouvre (décision du 23/12). Leur résultat porte le même objet
en JSON dans `content[0].text` et dans `structuredContent` : le résultat habituel, plus `slug`,
et `url` quand il ne l'a pas déjà :

```json
{ "slug": "<slug de la page>", "url": "https://<slug>.<hôte de base>/" }
```

`url` est l'adresse publique de la page (`canvasUrl`). LibreChat retrouve l'app d'une page par
`structuredContent.url` : un lien vers cette adresse dans une réponse rouvre le panneau. Un
refus (`isError: true`) n'a pas de `structuredContent`.

### La coquille `ui://canvas-drop/page-v1.html`

- `mimeType` : `text/html;profile=mcp-app`.
- `_meta.ui`, sur la ressource listée comme sur le contenu lu :

  ```json
  {
    "csp": { "frameDomains": ["https://*.<hôte de base>"] },
    "preferredDisplayMode": "fullscreen"
  }
  ```

  `frameDomains` se déduit de `CANVAS_DROP_BASE_URL` et `CANVAS_DROP_URL_MODE` : tous les
  sous-domaines de l'hôte de base en mode `subdomain`, l'origine de base en mode `path`.
  `preferredDisplayMode` demande à l'hôte d'ouvrir le panneau latéral sans clic (extension de
  Claude, reprise par le patch LibreChat).
- Le HTML est écrit à la main, sans paquet : il ne parle que les messages MCP Apps dont il a
  besoin (spec 2026-01-26), en JSON-RPC par `postMessage` vers `window.parent` seul :
  `ui/initialize`, puis `ui/notifications/initialized` et `ui/notifications/size-changed`
  (hauteur `PAGE_APP_PREFERRED_HEIGHT_PX`) ; il répond à `ping` et `ui/resource-teardown`.
- À `ui/notifications/tool-result`, il lit `structuredContent.slug`, appelle `resources/read`
  sur `canvas-embed://<slug>` par le pont de l'hôte, et pose un cadre vers l'adresse rendue.
  Il refuse un slug hors de `[a-z0-9-]{1,63}` et une adresse qui n'est pas `http(s)`.
- Ce qu'il affiche à la place de la page : l'erreur de l'outil quand l'outil a échoué ;
  « not published yet » (`NOT_PUBLISHED`) ; « cannot open this page » (`canvas not found`) ;
  « does not allow showing pages here » (`EMBED_DISABLED`) ; sinon le message reçu.

### Le modèle de ressource `canvas-embed://{slug}`

- Non listé (`list: undefined`) : `resources/list` ne le montre pas, seul
  `resources/templates/list` le décrit, en `text/plain`.
- Chaque lecture rend un lien d'entrée NEUF, celui de `create_embed_link` (`embedLinkFor`) :
  à usage unique, valable `CANVAS_DROP_EMBED_LINK_TTL_SECONDS`, fait pour la personne de la
  connexion MCP, avec son droit de voir la page, et inscrit au journal d'audit
  (`embed_link_create`). Le slug est le slug canonique ; un alias n'est pas lu.
- Contenu : `{ "uri": "canvas-embed://<slug>", "mimeType": "text/plain", "text": "<adresse
  d'entrée>" }` dans `contents[0]`.
- Refus : une erreur JSON-RPC `-32602` dont le message est le texte de refus de
  `create_embed_link` (`canvas not found`, `NOT_PUBLISHED: …`, `EMBED_DISABLED: …`).

### Le montage en prod

La vue de l'app tourne dans LibreChat sur une origine de bac à sable propre à canvas-drop,
non opaque (`allow-scripts allow-same-origin allow-forms`). Elle encadre la page, qui reste
sur son sous-domaine. Trois barrières, déjà en place côté canvas-drop :

- `frame-ancestors` des pages servies en intégration = l'hôte exact du bac à sable + l'origine
  du chat, par `CANVAS_DROP_EMBED_FRAME_ANCESTORS`, qui refuse un joker. Une autre app, sur un
  autre hôte, ne peut pas encadrer la page.
- L'API d'une page (`/v1/c/<slug>/*`) n'ouvre le CORS qu'à l'origine de la page : l'origine du
  bac à sable n'en obtient rien, même avec le cookie de cadre (`403 CROSS_CANVAS_FORBIDDEN`,
  aucun `Access-Control-Allow-Origin`).
- La route d'entrée n'accepte un lien qu'une fois.

Les droits de la page dans le cadre sont ceux de la vue : ni popup, ni fenêtre modale, ni
téléchargement.

Geste de prod côté canvas-drop, dans l'application Coolify de canvas-drop :

```text
CANVAS_DROP_EMBED_FRAME_ANCESTORS=https://canvas-drop-sandbox.yvonnickfrin.dev https://snotra.yvonnickfrin.dev
```

`CANVAS_DROP_EMBED_SECRET` doit déjà être posé (sinon l'intégration reste coupée), puis
l'image de cette branche redéployée. Côté LibreChat : le nom d'hôte du bac à sable (DNS et
certificat) et son patch, hors de ce dépôt.

## Le contrat de `verify_canvas` (VC1)

### Appel et droits

- Outil MCP `verify_canvas`, inscrit seulement avec `CANVAS_DROP_VERIFY=on`. Éteint, il n'est
  pas listé, et `whoami` annonce le nombre d'outils réellement inscrits.
- Entrée `{ "id": "<identifiant de la page>", "steps"?: [...] }` : un identifiant, jamais une
  adresse (le schéma refuse `:`, `/` et `.`). L'outil n'ouvre que l'adresse de la page
  (`canvasUrl`). `steps` (V2) est facultatif ; sans lui, l'outil fait comme avant.
- Annotations : `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.
- Droits : la garde de rôle commune, minimum `editor` comme `inspect_version`. Page inconnue
  et page que la personne ne peut pas éditer se lisent pareil : `canvas not found`.
- Chaque passage s'écrit au journal d'audit, action `canvas_verify`.

### Sortie

Le rapport en JSON dans `content[0].text` et dans `structuredContent` (schéma dans
`apps/server/src/verify/output.ts`, plus `canvasId` et `version`), suivi d'un bloc image JPEG
du premier écran (1280x800) quand la capture tient sous la limite. `status` vaut `ok`,
`errors`, `load_failed` ou `timed_out`. `blocked` liste ce que le vérificateur a coupé
lui-même (autre hôte, écriture, WebSocket, navigation hors de la page, budget).

Tout texte lu dans la page (console, titre, adresses) est une donnée non fiable : chaque
adresse perd sa requête et son fragment, et l'adresse d'entrée de T2 comme les jetons
`cdl1` / `cds1` sont remplacés par `[retiré]`.

### Refus

`isError: true`, avec ce texte en tête de `content[0].text` :

| Texte | Cas |
|---|---|
| `canvas not found` | page inconnue ou que la personne ne peut pas éditer |
| `ARCHIVED:` | page archivée, pour qui l'édite |
| `NOT_PUBLISHED:` | page sans version en ligne |
| `PRIVATE_NEEDS_EMBED:` | page qu'un visiteur anonyme ne peut pas ouvrir (restreinte, organisation, mot de passe, partage expiré, lien public hors service), quand l'intégration de T2 est coupée. Configurée, une telle page s'ouvre avec les droits de l'appelant (VC2) |
| `STEPS_REFUSED:` | gestes au-delà d'un plafond de la configuration : trop de gestes, `wait` trop long, `value` trop longue (V2). Un geste mal formé (sélecteur CSS, champ inconnu, touche hors liste, rôle hors liste) est refusé par le schéma d'entrée. Dans les deux cas, avant d'ouvrir le navigateur |
| `VERIFY_BUSY:` | une autre vérification tourne déjà |
| `VERIFY_UNAVAILABLE:` | Chromium n'a pas démarré. La raison va au journal du serveur seulement, niveau erreur, message `verify_canvas: the verification browser could not start` : champ `cause` avec le nom et le message de l'erreur de lancement, chemins de fichiers remplacés par `<path>`, coupés à `VERIFY_LAUNCH_CAUSE_MAX_CHARS` (`verify/run.ts`). La réponse à l'appelant reste ce texte seul |

### Les gestes (V2)

Contrat dans `apps/server/src/verify/steps.ts`. Les gestes se jouent dans l'ordre, après le
chargement et l'attente `SETTLE_MS`, avant la capture :

| Geste | Champs | Effet |
|---|---|---|
| `click` | `target` | clique la cible |
| `fill` | `target`, `value` | remplit le champ de la cible |
| `press` | `key` | `Enter`, `Tab`, `Escape` ou une flèche |
| `scroll` | `direction` (`down`, `up`) | un écran (800 px) |
| `wait` | `ms` | attend |
| `read` | — | rend le texte affiché par la page à ce moment |

Une cible vaut `{ "text": "…" }` (texte visible) ou `{ "role": "button", "name": "…" }` (rôle
et nom accessibles, rôle pris dans une liste fermée), jamais un sélecteur CSS ni du code ;
la première cible visible est prise (un double caché placé avant ne compte pas). Chaque geste
rend `ok`, `target_not_found` (cible absente au bout de `STEP_TIMEOUT_MS`, ou élément qui
refuse le geste, comme un `fill` sur un bouton), `timed_out` (cible présente qui ne réagit pas
à temps, clavier ou molette en échec, ou temps des gestes épuisé) ou `skipped` ; après un geste qui n'est pas `ok`, les suivants sont
`skipped`, et le rapport revient quand même. Une page qui ne charge pas ne joue aucun geste.
Le texte d'un `read` est coupé à `MAX_READ_CHARS`, nettoyé comme les autres textes de la page
(`scrubText`) et marqué `untrusted: true`. La garde des écritures et la coupure des
navigations hors de la page valent pendant les gestes : un clic qui fait écrire la page est
répondu `204` et compté dans `blocked`, la page croit avoir enregistré, rien ne l'est. Un
geste qui fait quitter l'adresse de la page (autre origine, ou en mode `path` un chemin hors
de `/c/<slug>/` : autre page, tableau de bord) est coupé par une réponse `204` au cadre
principal : la page reste en place, le geste porte `navigationBlocked: true`, `blocked`
compte une `navigation`. Une sortie qui ne passe par aucune requête (lien vers `about:blank`,
`history.back()` qui ramène à la première adresse) ne peut pas être coupée : après chaque geste,
l'outil compare l'adresse du cadre principal à celle de la page ; hors d'elle, le geste porte
`leftPage: true`, les gestes suivants sont `skipped`, et le rapport ne rend ni titre ni capture
(`screenshotError: OFF_PAGE`). Un téléchargement est refusé par le navigateur et compté dans
`blocked`, raison `download`. La description de l'outil demande de ne jamais remplir un
secret : la page peut renvoyer ce qui est tapé vers un hôte qu'elle a le droit de lire.

Le schéma d'entrée borne lui-même la liste à 100 gestes et une `value` à 10 000 caractères
(`VERIFY_SCHEMA_MAX_STEPS`, `VERIFY_SCHEMA_MAX_FILL_CHARS`), au-delà de tout plafond réglable :
un appel énorme est refusé à la lecture. Un plafond réglé plus haut que ces bornes ne sert à
rien.

### Le navigateur

- Page publique : aucun cookie, aucune identité ; la page est vue comme par un visiteur anonyme.
- Toute autre page (VC2) : l'outil fabrique en mémoire le lien d'entrée de T2 au nom de
  l'appelant, par la fonction de `create_embed_link` (`makeEmbedLink`), juste avant
  l'ouverture ; il vaut `CANVAS_DROP_EMBED_LINK_TTL_SECONDS`. Le navigateur l'ouvre : la
  route d'entrée pose le cookie de cadre et répond `303` vers la page, que la même
  navigation charge, une seule fois. Rien de l'entrée n'est relevé : écouteurs et budget de
  requêtes partent de la requête du document de la page, après la redirection, quand le
  jeton a quitté l'adresse. Une navigation qui n'atteint pas la page (entrée refusée,
  réseau, autre adresse) rend `load_failed` avec `loadError: EMBED_ENTRY_FAILED` et le
  statut HTTP, jamais le message de Playwright ; une page qui répond autre chose que 200
  après une entrée réussie rend `PAGE_LOAD_FAILED`. Une entrée qui mène à une autre page web
  que la page ne rend ni titre ni capture (`screenshotError: OFF_PAGE`) ; une entrée
  injoignable (connexion refusée, délai) reste `load_failed` avec la capture de ce qui
  s'affiche. Le lien ne sort ni dans la réponse, ni
  dans le journal d'audit (seul `embed_session_start` de l'entrée s'y ajoute). Le journal
  du serveur écrit le chemin `/.well-known/canvas-drop/embed`, comme toute requête, jamais
  sa requête ni le jeton (test en vrai Chromium). La garde des écritures tient aussi avec
  ces droits : le stockage de la page reste inchangé (même test).
- La politique des pages de T1 s'applique (`bypassCSP: false`) : le vérificateur voit les
  refus de la politique dans `consoleErrors`, comme la console d'un visiteur. Il ne glisse
  aucun script dans la page ; titre, capture, console et requêtes passent hors de la
  politique (test en vrai Chromium `apps/server/src/verify/page-policy.integration.test.ts`).
- Seuls l'hôte de base, ses sous-domaines (les pages) et les CDN de
  `CANVAS_DROP_VERIFY_CDN_HOSTS` sont joignables, en lecture (`GET`, `HEAD`). Une écriture
  vers un hôte permis reçoit une réponse vide `204` simulée, avec les en-têtes CORS de
  l'origine qui écrit, et reste notée dans `blocked`, raison `write` : la page continue
  comme chez un visiteur, et rien n'est écrit. Une requête vers un
  autre hôte est abandonnée.
- Les `SharedWorker` sont coupés au lancement (`--disable-blink-features=SharedWorker`) : leurs
  requêtes ne passent pas par `context.route`, et un `POST` en partait vers la page, mesuré en
  vrai Chromium (Playwright 1.66).
- Chromium ne résout aucun nom hors de la liste (`--host-resolver-rules=MAP * ~NOTFOUND`, sauf
  les hôtes permis).
- La place de vérification reste prise jusqu'à la fermeture réelle de Chromium, même quand la
  réponse n'attend plus ; le lancement est borné par `VERIFY_TIMEOUT_MS`.

## Les variables

| Variable | Effet |
|---|---|
| `CANVAS_DROP_PAGE_CSP` | politique de toutes les réponses d'un hôte de page, octet pour octet, sur une ligne (un caractère de contrôle fait refuser le démarrage). Absente en production : le démarrage est refusé. Absente hors production : en-têtes de l'amont |
| `CANVAS_DROP_EMBED_SECRET` | clé HMAC-SHA256 des jetons. Au moins 32 caractères, différente de `CANVAS_DROP_SESSION_SECRET`. Absente : intégration coupée |
| `CANVAS_DROP_EMBED_FRAME_ANCESTORS` | origines exactes, séparées par des espaces, en `https://`, sans chemin ni joker, l'hôte en nom DNS (lettres, chiffres, tirets, points ; un `;` injecterait une directive). Vide : intégration coupée. Avec l'app des pages : l'hôte du bac à sable de canvas-drop dans LibreChat, puis l'origine du chat (valeur de prod au § « Le montage en prod ») |
| `CANVAS_DROP_EMBED_LINK_TTL_SECONDS` | durée du lien, 120 par défaut |
| `CANVAS_DROP_EMBED_SESSION_TTL_SECONDS` | durée de la session de cadre, 1800 par défaut |
| `CANVAS_DROP_VERIFY` | `on` inscrit `verify_canvas` et installe Chromium au démarrage (absent : démarrage refusé). `off` par défaut. Tout autre mot fait refuser le démarrage. En production, `on` exige `CANVAS_DROP_SCREENSHOTS_SANDBOX=on` |
| `CANVAS_DROP_VERIFY_CDN_HOSTS` | noms d'hôtes nus, séparés par des espaces, que la page peut lire. Sans schéma, chemin, port ni joker. Un hôte absent des sources `https://` de `CANVAS_DROP_PAGE_CSP` fait refuser le démarrage |
| `CANVAS_DROP_VERIFY_TIMEOUT_MS`, `_SETTLE_MS`, `_MAX_REQUESTS`, `_MAX_BYTES`, `_MAX_CONSOLE_ERRORS`, `_MAX_FAILED_REQUESTS`, `_MAX_TEXT_CHARS`, `_MAX_SCREENSHOT_BYTES`, `_CONCURRENCY` | remplacent chacune une limite nommée de `verify-env.ts` (20 000 ms, 1 500 ms, 200 requêtes, 20 Mio, 50, 50, 500 caractères, 1 Mio, 1). Entier d'au moins 1 |
| `CANVAS_DROP_VERIFY_MAX_STEPS`, `_STEP_TIMEOUT_MS`, `_MAX_WAIT_MS`, `_STEPS_TIMEOUT_MS`, `_MAX_FILL_CHARS`, `_MAX_READ_CHARS` | plafonds des gestes de V2 (20 gestes, 2 000 ms pour trouver une cible, 5 000 ms par `wait`, 10 000 ms pour tous les gestes, 500 et 2 000 caractères). Valeurs fixées sur les pages d'essai de V2 (minuteur : clic, lecture, attente de 2 s, lecture ; suivi : clic, lecture), jouées en moins de 3 s. Le démarrage est refusé si `_STEPS_TIMEOUT_MS` n'est pas sous `_TIMEOUT_MS`, ou si `_MAX_WAIT_MS` ou `_STEP_TIMEOUT_MS` le dépasse |

Le plafond des nonces brûlés gardés en mémoire est la constante `EMBED_LINK_NONCE_CAP`
(10 000). Plein de nonces encore valides, il refuse les liens neufs plutôt que d'en oublier un.

## Les limites assumées

- **Nonces brûlés en mémoire, par processus.** Après un redémarrage, un lien de moins de deux
  minutes peut resservir une fois (risque accepté par la spec). Avec plusieurs instances
  derrière un répartiteur, un lien pourrait servir une fois par instance : la branche suppose
  une seule instance, comme le déploiement Coolify actuel.
- **Plafond des nonces.** Une personne connectée qui ouvrirait 10 000 liens en deux minutes
  bloquerait les liens neufs de tous jusqu'à leur expiration. Les appels à `/mcp` passent par
  la limite de débit de l'amont.
- **Un cookie de session normal, même invalide, désactive la session de cadre.** Une autre page
  ouverte dans le même panneau peut poser un tel cookie sur `.<hôte de base>` et couper les
  cadres de cette partition : un déni de service, sans gain de droits. Un débordement de la
  jarre à cookies ferait de même ; on ne le corrige pas.
- **L'adresse d'entrée marche aussi hors cadre.** Ouverte en premier plan, elle pose le cookie
  dans la partition de l'hôte de la page. Quelqu'un qui pousserait une autre personne à ouvrir
  son propre lien la ferait agir sous son nom, sur cette seule page, trente minutes.
- **La garde des hôtes de page fait seule barrage.** Le résolveur de cadre agit
  sur tout l'hôte de la page ; seule la garde de l'amont (`canvas-host-guard.ts`) y ferme
  l'API de gestion, `/mcp` et `/v1/canvases`, comme pour la session normale. Un test le fixe.

- **VC2 : l'entrée a son propre budget**, avec les mêmes plafonds de requêtes et d'octets que
  la page, sans entamer celui de la page. Les requêtes d'une page d'erreur d'entrée (401) ne
  sont pas relevées ; les écritures y restent coupées (test).
- **V2 : `/sdk/v1.js` ne se charge pas dans une page privée ouverte par le lien d'entrée**,
  en mode `path` : le paquet est derrière la connexion du tableau de bord, que la session de
  cadre ne remplace pas (mesuré : 401). Le test « Suivi » écrit donc comme `kv.set` du SDK,
  par un `fetch` direct, alors que la spec dit « par le SDK » : c'est une limite du mode
  `path`, laissée en l'état. En mode `subdomain`, la relecture a mesuré par en-têtes que le
  cookie de cadre ouvre `/sdk/v1.js` ; ce n'est pas vérifié dans un vrai navigateur en
  `https`, à constater à la mise en service.
- **VC2 n'est prouvé qu'en mode `path` sur `http://localhost`.** Chromium y accepte le cookie
  `__Secure-` partitionné. Le mode `subdomain` (cookie posé sur `.<hôte de base>`) en `https`
  n'est pas essayé hors de la prod.
- **Contrôle des CDN au démarrage, au plus près.** Il lit les hôtes de toutes les sources
  `https://` de `CANVAS_DROP_PAGE_CSP`, `frame-ancestors` compris, et ne comprend ni joker
  (`https://*.exemple.com`) ni source sans schéma : un hôte couvert par eux seuls fait refuser le démarrage. La
  politique de prod n'en a pas (test `packages/shared/src/config/verify-env.test.ts`), et
  Chromium applique de toute façon la politique de la page.
- **Révision du catalogue.** `CATALOG_REVISION` compte le descripteur de `verify_canvas` même
  avec `CANVAS_DROP_VERIFY=off` : elle est stable, mais diffère de celle de l'amont.
- **Règles de spéculation.** `<script type="speculationrules">` fait des `GET` vers les hôtes
  permis sans passer par `context.route` : hors budget, mais en lecture seule ; les scripts de
  la page préchargée n'ont pas tourné à l'essai.
- **Redirections : une hypothèse, pas une garde.** Playwright ne fait pas passer la cible
  d'une redirection par `context.route` : seule la première requête de la navigation y passe
  (c'est aussi ce qui laisse la page de VC2 se charger après le `303` de l'entrée). La coupure
  des navigations hors de la page ne voit donc pas une redirection. On suppose qu'aucune
  réponse servie dans la page ne redirige hors d'elle : canvas-drop sert des fichiers
  statiques, sans redirection choisie par la page. Les redirections du serveur relevées le
  15/12 :
  - la porte du mot de passe renvoie au même chemin ;
  - un alias de slug n'est jamais l'adresse de la page : sa première requête est déjà coupée ;
  - la connexion de la passerelle (`/auth/login`) ne vise qu'un visiteur sans identité sur
    une page qui en demande une, ce que la vérification ne rencontre pas (page publique, ou
    cookie de cadre de VC2) ;
  - **en mode `subdomain`**, la page est tout son hôte, et la garde des hôtes de page
    (`canvas-host-guard.ts`) répond à `/auth/login` et `/auth/accounts` par un `302` vers
    l'hôte de base. Ce cas contredisait l'hypothèse. Un geste vers un chemin de
    plateforme de l'hôte (`/auth/…`, `/api/…`, `/mcp`, etc., la liste `isPlatformPath` de
    la garde, exportée pour l'outil) est donc coupé comme une sortie de la page
    (`navigationBlocked`). Le chemin est comparé décodé, comme Hono le lit : un lien
    `/auth/%6Cogin` est coupé aussi, et un chemin qui ne se décode pas l'est également.
    Aucun contenu de page ne vit sous ces préfixes : la garde y répond `404` ou `302`.
    Prouvé avec le faux navigateur seulement : le mode `subdomain` ne tourne pas en local
    (ci-dessous).

  En mode `path`, aucun de ces chemins n'est sous `/c/<slug>/`. Le reste de l'hypothèse
  n'est pas vérifié en vrai Chromium. Si elle tombe, le rapport le montre après coup : le
  geste qui a mené ailleurs porte `leftPage: true`.
- **Fuite par `dns-prefetch`.** Sans la règle de résolution de Chromium, elle n'est pas
  mesurée.
- **Essai local en mode `path`.** canvas-drop refuse le mode `subdomain` sur une base
  `localhost`, et une base nip.io échoue sur l'OAuth (« Issuer URL must be HTTPS »). Les tests en
  vrai Chromium tournent donc en mode `path` ou contre un petit serveur sur `demo.localhost`.

## Les tests

```bash
pnpm install
pnpm exec vitest run apps/server/src/embed apps/server/src/verify apps/server/src/mcp packages/shared
# L'app des pages seule (coquille jouée contre une fausse fenêtre) :
pnpm exec vitest run apps/server/src/mcp/page-app.test.ts
# Vrai Chromium, à la demande :
CANVAS_DROP_TEST_SCREENSHOTS=1 pnpm exec vitest run apps/server/src/verify/run.integration.test.ts apps/server/src/verify/page-policy.integration.test.ts apps/server/src/verify/steps.integration.test.ts apps/server/src/mcp/verify-private.integration.test.ts
```

Le contrôle de `UPSTREAM.md` et ses tests tournent au `pre-push` du fork
([`.githooks/pre-push`](.githooks/pre-push)). `pnpm install` le branche seul : le script
`prepare` du `package.json` racine lance `scripts/install-snotra-hooks.mjs`, qui pose
`core.hooksPath .githooks` (et le dit, sans rien poser, là où il n'y a pas de dépôt git,
comme la construction Docker). Ses tests tournent aussi dans la suite racine
(`scripts/*.test.mjs`) :

```bash
pnpm exec vitest run scripts/snotra-upstream.test.mjs scripts/install-snotra-hooks.test.mjs
node scripts/snotra-upstream.mjs   # vérifie HEAD
```

`apps/server/src/mcp/server.test.ts` installe un runtime de vérification factice pour tout le
fichier : l'inventaire y est celui de `CANVAS_DROP_VERIFY=on`. La suite complète de l'amont se
lance comme d'habitude (`pnpm test:sqlite`, `pnpm test:pg`).

## Les points de branchement dans les fichiers de l'amont

Pour monter de version, suivre la procédure de [`UPSTREAM.md`](UPSTREAM.md) : une fusion,
jamais un rebase, pour garder les hash. Le crochet ne protège du rebase que la branche
`snotra` : une autre branche de travail rebasée se pousse sans contrôle, et ne doit pas
rejoindre `snotra` autrement que par une fusion. Chaque ligne ajoutée porte le commentaire
`fork (snotra)`, `fork (snotra) VC1` ou `fork (snotra) VC2`.

| Fichier | T1 et T2 | VC1, VC2 |
|---|---|---|
| `packages/shared/src/config/env.ts` | import de `embed-env.js` ; variables `CANVAS_DROP_PAGE_CSP` et `CANVAS_DROP_EMBED_*` dans le schéma ; contrôles dans le `superRefine` ; `pageCsp` et `embed` dans l'objet rendu | import de `verify-env.js` ; `...VERIFY_ENV_SHAPE` après `CANVAS_DROP_SCREENSHOTS_MAX_ATTEMPTS` ; `checkVerifyEnv(r, ctx, r.CANVAS_DROP_PAGE_CSP)` en tête du `superRefine` ; `verify: verifyConfigOf(r)` après `mcp` |
| `packages/shared/src/index.ts` | — | `export * from "./config/verify-env.js";` |
| `apps/server/src/app.ts` | `pagePolicy` juste après le middleware qui pose `config` ; route d'entrée et résolveur de session de cadre | — |
| `apps/server/src/index.ts` | `assertPagePolicyConfigured(config)` après `loadConfig()` | `await startVerify(config, …chromium)` après `createLogger(config)` |
| `apps/server/src/mcp/tool-roles.ts` | `create_embed_link: "any"` | `verify_canvas: "editor"`, après `inspect_version` |
| `apps/server/src/mcp/tool-descriptors.ts` | entrée `create_embed_link` | import de `verifyCanvasDescriptor` ; entrée `verify_canvas` en fin de table |
| `apps/server/src/mcp/server.ts` | `registerEmbedTool(server, deps, caller)` | `registerVerifyTool(server, deps, caller, requireRole)` après `list_pins` ; dans `whoami`, `catalog.tools` moins `verifyToolsHidden()` |
| `apps/server/src/mcp/server.test.ts` | — | runtime factice (`beforeAll` / `afterAll`) ; entrée `verify_canvas` dans la matrice des rôles |
| `package.json` (racine) | — | script `prepare` : `node scripts/install-snotra-hooks.mjs` |
| `apps/server/src/http/canvas-host-guard.ts` | — | V2 : `export` de `isPlatformPath`, lu par `verify/run.ts` |
| `apps/server/src/integration/scenario-harness.ts` | — | VC2 : options `strategy` (une identité par en-tête seulement, pour un navigateur sans identité) et `rootLogger` (lire le journal du serveur) de `makeHarness` ; option `log` de `connectMcp` (lire ce que journalisent les outils MCP) |

L'app des pages ajoute ces lignes, marquées `fork (snotra)` :

| Fichier | App des pages |
|---|---|
| `apps/server/src/mcp/tool-descriptors.ts` | import de `PAGE_APP_URI` ; `_meta: { ui: { resourceUri: PAGE_APP_URI } }` sur `deploy_canvas`, `finalize_deploy`, `publish_draft`, `publish_changes` ; `slug` dans l'`outputSchema` de `publish_changes` |
| `apps/server/src/mcp/server.ts` | import de `page-app.js` ; `registerPageApp(server, deps, caller)` après `registerEmbedTool` ; `pageResult(…)` au retour de `deploy_canvas`, `finalize_deploy`, `publish_changes` |
| `apps/server/src/mcp/draft-tools.ts` | import de `pageResult` ; `pageResult(…)` au retour de `publish_draft` |

Les annotations des outils ajoutent ces lignes, marquées `fork (snotra)` :

| Fichier | Annotations des outils |
|---|---|
| `apps/server/src/mcp/tool-descriptors.ts` | import de `applyToolAnnotations` ; `applyToolAnnotations(descriptors)` juste après la table des descripteurs |

Les annotations de l'amont (`read`, `add`, `change`, `external`) restent dans le fichier ;
la table de `apps/server/src/mcp/tool-annotations.ts` les remplace au chargement, avant tout
enregistrement et avant le calcul de `CATALOG_REVISION`. Un outil ajouté par l'amont sans
ligne dans cette table fait échouer le typecheck (`satisfies Record<ToolName, …>`).
