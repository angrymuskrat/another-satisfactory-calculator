import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { emptyWorkspace, parseWorkspace, validateWorkspaceCatalog } from '../../packages/domain/worlds';
import type { Catalog } from '../../packages/domain/types';
import { parseCatalogPlan } from '../../packages/domain/worldPlanValidation';
import { requirePlannerObjective } from '../../packages/domain/plannerCompatibility';
import catalogJson from '../../packages/game-data/catalog.json';
import { apiError, rejection } from './errors';

const catalog = catalogJson as Catalog;
const bodySchema = z.strictObject({ expectedOwnerId: z.string().uuid(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), workspace: z.unknown() });
export function registerWorldRoutes(app: FastifyInstance, db: DatabaseSync) {
  app.register(async routes => {
    routes.addHook('preHandler', async (request, reply) => {
      if (!request.user) return reply.code(401).send(apiError('api.worldsLoginRequired'));
    });
    routes.get('/api/workspace', async request => {
      const row = db.prepare('SELECT revision, data FROM workspaces WHERE user_id = ?').get(request.user!.id) as { revision: number; data: string } | undefined;
      return { ownerId: request.user!.id, revision: row?.revision ?? 0, workspace: row ? JSON.parse(row.data) : emptyWorkspace(catalog.version) };
    });
    routes.put('/api/workspace', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
      const body = bodySchema.parse(request.body);
      if (body.expectedOwnerId !== request.user!.id) return reply.code(409).send(apiError('api.ownerChanged'));
      let workspace;
      try {
        workspace = parseWorkspace(body.workspace, value => requirePlannerObjective(parseCatalogPlan(value, catalog)));
        validateWorkspaceCatalog(workspace, catalog);
      } catch (error) {
        return reply.code(400).send(rejection(error, 'api.invalidWorkspace'));
      }
      // Одна атомарная запись охватывает мир и все его snapshots. Владение берётся только из сессии.
      const data = JSON.stringify(workspace);
      const ownerId = request.user!.id;
      const updated = body.revision === 0
        ? db.prepare('INSERT INTO workspaces (user_id, revision, data) VALUES (?, 1, ?) ON CONFLICT(user_id) DO NOTHING RETURNING revision').get(ownerId, data)
        : db.prepare('UPDATE workspaces SET revision = revision + 1, data = ? WHERE user_id = ? AND revision = ? RETURNING revision').get(data, ownerId, body.revision);
      if (!updated) return reply.code(409).send(apiError('api.workspaceConflict'));
      return { ownerId, revision: updated.revision, workspace };
    });
  });
}
