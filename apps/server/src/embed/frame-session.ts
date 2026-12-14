import type { Config } from "@canvas-drop/shared";
import type { User } from "@canvas-drop/shared/db";
import { isEmailAllowed } from "../auth/identity-mapping.js";
import type { AllowedEmailsRepository } from "../db/repositories/allowed-emails.js";
import type { UsersRepository } from "../db/repositories/users.js";
import type { Logger } from "../log/logger.js";

/**
 * Fork (snotra) T2: what the entry route, the frame-session resolver and the
 * `create_embed_link` tool share.
 */

/** Path of the entry route on a page host. `.well-known` keeps it clear of page files. */
export const EMBED_ENTRY_PATH = ".well-known/canvas-drop/embed";

/** Frame cookie name. One per page, so two pages framed side by side never collide;
 *  `__Secure-` makes the browser refuse it without `Secure`. */
export function embedCookieName(canvasId: string): string {
  return `${EMBED_COOKIE_PREFIX}${canvasId}`;
}

/** Common start of every frame cookie name. */
export const EMBED_COOKIE_PREFIX = "__Secure-cd_embed_";

/** The integration runs only with a key and at least one framing origin. */
export function embedEnabled(config: Config): config is Config & { embed: { secret: string } } {
  return config.embed.secret !== undefined && config.embed.frameAncestors.length > 0;
}

export interface EligibleUserDeps {
  config: Config;
  users: Pick<UsersRepository, "findById">;
  allowedEmails: Pick<AllowedEmailsRepository, "isAllowed">;
  log?: Logger;
}

/**
 * The gateway's checks on a person named by a token: the account exists, is not blocked
 * and may still sign in. Null when any fails. Run on every request, so a block or an
 * allowlist removal takes effect at once.
 */
export async function findEligibleUser(
  deps: EligibleUserDeps,
  userId: string,
): Promise<User | null> {
  const user = await deps.users.findById(userId);
  if (!user || user.isBlocked) return null;
  if (!(await isEmailAllowed(user.email, deps.config, deps.allowedEmails, deps.log))) return null;
  return user;
}
