# Fork snotra : `verify_canvas` (tranche VC1)

Spec de référence : snotra, branche `dev`, commit `8e68a388`, section « L'outil `verify_canvas` ».
Branche `verify-canvas`, partie de `87f8ec6c`.

## Fichiers neufs

- `packages/shared/src/config/verify-env.ts` (+ test) : variables `CANVAS_DROP_VERIFY*`,
  limites nommées, liste des CDN, refus en production sans bac à sable, contrôle contre
  `CANVAS_DROP_PAGE_CSP` prêt pour T1.
- `apps/server/src/verify/` : `network-gate.ts` (liste permise, arguments de lancement),
  `run.ts` (un passage dans Chromium), `output.ts` (schéma de sortie, filtre `[retiré]`),
  `runtime.ts` (runtime installé au démarrage), `testing.ts` (faux navigateur, exclu de la
  construction), tests unitaires et `run.integration.test.ts` (vrai Chromium, opt-in
  `CANVAS_DROP_TEST_SCREENSHOTS=1`).
- `apps/server/src/mcp/verify-descriptor.ts` (descripteur seul, sans le code du navigateur),
  `apps/server/src/mcp/verify-tool.ts` (+ test).

## Points de branchement dans les fichiers de l'amont

Chaque ligne porte le commentaire `fork (snotra) VC1`.

| Fichier | Ce qui est ajouté |
|---|---|
| `packages/shared/src/config/env.ts` | import de `verify-env.js` ; `...VERIFY_ENV_SHAPE` dans le schéma, après `CANVAS_DROP_SCREENSHOTS_MAX_ATTEMPTS` ; `checkVerifyEnv(r, ctx)` en tête du `superRefine` ; `verify: verifyConfigOf(r)` dans l'objet rendu, après `mcp` |
| `packages/shared/src/index.ts` | `export * from "./config/verify-env.js";` |
| `apps/server/src/index.ts` | import de `startVerify` ; `await startVerify(config, …chromium)` juste après `createLogger(config)` |
| `apps/server/src/mcp/tool-roles.ts` | `verify_canvas: "editor"`, après `inspect_version` |
| `apps/server/src/mcp/tool-descriptors.ts` | import de `verifyCanvasDescriptor` ; entrée `verify_canvas` en fin de table |
| `apps/server/src/mcp/server.ts` | import de `registerVerifyTool, verifyToolsHidden` ; `registerVerifyTool(server, deps, caller, requireRole)` après `list_pins` ; dans `whoami`, `catalog.tools` moins `verifyToolsHidden()` |
| `apps/server/src/mcp/server.test.ts` | runtime factice installé pour tout le fichier (`beforeAll`/`afterAll`) ; entrée `verify_canvas` dans la matrice des rôles |

## À la fusion avec T1 et T2

- Après T1 : passer la politique des pages à `checkVerifyEnv(r, ctx, r.CANVAS_DROP_PAGE_CSP)`.
  Un hôte de `CANVAS_DROP_VERIFY_CDN_HOSTS` absent de ses sources `https://` refuse alors le
  démarrage (fonction et test déjà écrits).
- Avec T2 (`create_embed_link: "any"`) : les deux lignes de `tool-roles.ts`,
  `tool-descriptors.ts` et `server.ts` se suivent sans se recouvrir. VC2 remplace le refus
  `PRIVATE_NEEDS_EMBED` par le passage par le lien d'entrée, `loadError: EMBED_ENTRY_FAILED`.

## Écarts et constats

- `CATALOG_REVISION` compte le descripteur même avec `off` : la révision est stable, mais
  diffère de celle de l'amont.
- Une écriture coupée par la garde (toute méthode autre que `GET` ou `HEAD`) reçoit une
  réponse vide `204` simulée, avec les en-têtes CORS de l'origine qui écrit, et reste notée
  dans `blocked`, raison `write` (décision du 15/12, nuit). La page continue comme chez un
  visiteur, et rien n'est écrit. Une requête vers un autre hôte reste abandonnée.
- Les `SharedWorker` sont coupés au lancement (`--disable-blink-features=SharedWorker`) :
  leurs requêtes ne passent pas par `context.route`, et un `POST` en partait vers la page,
  mesuré en vrai Chromium (Playwright 1.66).
- Chromium ne résout aucun nom hors de la liste (`--host-resolver-rules=MAP * ~NOTFOUND`,
  sauf les hôtes permis). Une fuite par `dns-prefetch` sans cette règle n'est pas mesurée.
- Les règles de spéculation (`<script type="speculationrules">`) font des `GET` vers les hôtes
  permis sans passer par `context.route` : hors budget, mais en lecture seule ; les scripts
  de la page préchargée n'ont pas tourné à l'essai.
- La place de vérification reste prise jusqu'à la fermeture réelle de Chromium (`closed`),
  même quand la réponse n'attend plus ; le lancement est borné par `VERIFY_TIMEOUT_MS`.
- L'essai local tourne en mode `path` : canvas-drop refuse le mode `subdomain` sur une base
  `localhost`, et une base nip.io échoue sur l'OAuth (« Issuer URL must be HTTPS »).
