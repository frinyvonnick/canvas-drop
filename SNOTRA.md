# Branche `snotra` du fork canvas-drop

Cette branche porte le patch de Snotra au-dessus de canvas-drop. Elle part de `87f8ec6c`, le
commit amont construit en production le 14/12. Elle sert deux tranches de la spec
`docs/reference/spec-canvas-panneau-librechat.md` du dépôt Snotra :

- **T1** : canvas-drop pose lui-même toute la politique des pages ;
- **T2** : un lien d'intégration signé ouvre une page dans un cadre de LibreChat.

Le code neuf vit dans `apps/server/src/embed/`, `apps/server/src/mcp/embed-tool.ts` et
`packages/shared/src/config/embed-env.ts`. Les fichiers de l'amont ne reçoivent que des
lignes d'inscription, marquées `fork (snotra)`.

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

## Les variables

| Variable | Effet |
|---|---|
| `CANVAS_DROP_PAGE_CSP` | politique de toutes les réponses d'un hôte de page, octet pour octet, sur une ligne (un caractère de contrôle fait refuser le démarrage). Absente en production : le démarrage est refusé. Absente hors production : en-têtes de l'amont |
| `CANVAS_DROP_EMBED_SECRET` | clé HMAC-SHA256 des jetons. Au moins 32 caractères, différente de `CANVAS_DROP_SESSION_SECRET`. Absente : intégration coupée |
| `CANVAS_DROP_EMBED_FRAME_ANCESTORS` | origines exactes, séparées par des espaces, en `https://`, sans chemin ni joker, l'hôte en nom DNS (lettres, chiffres, tirets, points ; un `;` injecterait une directive). Vide : intégration coupée |
| `CANVAS_DROP_EMBED_LINK_TTL_SECONDS` | durée du lien, 120 par défaut |
| `CANVAS_DROP_EMBED_SESSION_TTL_SECONDS` | durée de la session de cadre, 1800 par défaut |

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

## Les tests

```bash
pnpm install
pnpm exec vitest run apps/server/src/embed apps/server/src/mcp/embed-tool.test.ts packages/shared/src/config/embed-env.test.ts
```

La suite complète de l'amont se lance comme d'habitude (`pnpm test:sqlite`, `pnpm test:pg`).

## Monter de version

Rebaser `snotra` sur le nouveau commit amont. Les fichiers de l'amont touchés, une à quelques
lignes chacun :

- `packages/shared/src/config/env.ts`
- `apps/server/src/app.ts`, `apps/server/src/index.ts`
- `apps/server/src/mcp/server.ts`, `tool-roles.ts`, `tool-descriptors.ts`
