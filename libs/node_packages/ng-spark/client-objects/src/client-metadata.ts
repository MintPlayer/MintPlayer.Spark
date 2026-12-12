import { Injectable, inject } from '@angular/core';
import { SparkService } from '@mintplayer/ng-spark/services';
import type { EntityPermissions, EntityType } from '@mintplayer/ng-spark/models';

/** A client object's type and what this caller may do with it. */
export interface SparkClientTypeMetadata {
  entityType: EntityType;
  permissions: EntityPermissions;
}

/**
 * A JSON-only virtual type's definition and the caller's rights on it, fetched once per type (#753, D8): after that,
 * nothing about a client object goes to the server.
 *
 * Kept for the app's lifetime, as `SparkService.getQueryByName` keeps the query catalogue: a type's shape is static, and
 * a change of rights lands on the next load of the app. {@link clear} forgets everything, for a host that changes the
 * signed-in user without one.
 */
@Injectable({ providedIn: 'root' })
export class SparkClientMetadata {
  private readonly sparkService = inject(SparkService);
  private readonly cache = new Map<string, Promise<SparkClientTypeMetadata>>();

  /** The type named or aliased `type` (`GET /spark/types/{type}`) and its permissions. A failure is not kept. */
  get(type: string): Promise<SparkClientTypeMetadata> {
    let entry = this.cache.get(type);
    if (!entry) {
      entry = this.fetch(type);
      entry.catch(() => this.cache.delete(type));
      this.cache.set(type, entry);
    }
    return entry;
  }

  clear(): void {
    this.cache.clear();
  }

  private async fetch(type: string): Promise<SparkClientTypeMetadata> {
    const [entityType, permissions] = await Promise.all([
      this.sparkService.getEntityType(type),
      this.sparkService.getPermissions(type),
    ]);
    return { entityType, permissions };
  }
}

/**
 * Why client actions may not serve a type, or null when they may (#753, D11): only a JSON-only virtual type, with no
 * C# class, lives in the browser. A stored type's load, refresh and save stay on the server, where its rights and its
 * actions class are enforced.
 */
export function clientActionsRefusal(entityType: EntityType): string | null {
  return entityType.clrType
    ? `'${entityType.name}' is stored (${entityType.clrType}); client actions serve only JSON-only virtual types.`
    : null;
}
