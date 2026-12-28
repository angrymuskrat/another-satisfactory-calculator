import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { z, ZodError } from 'zod';
import { parseWorkspace, validateWorkspaceCatalog, type Workspace } from '../../packages/domain/worlds';
import type { Catalog } from '../../packages/domain/types';
import type { WorkspaceChanges } from '../../packages/domain/workspaceChanges';
import { parseCatalogPlan } from '../../packages/domain/worldPlanValidation';
import { requirePlannerObjective } from '../../packages/domain/plannerCompatibility';
import catalogJson from '../../packages/game-data/catalog.json';
import { DomainError } from '../../packages/domain/messages';
import { apiError, rejection } from './errors';
import { readWorkspace, writeChanges } from './workspaceStore';

const catalog = catalogJson as Catalog;
const base = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const record = z.looseObject({ id: z.string().min(1).max(200) });
const removed = z.strictObject({ id: z.string().min(1).max(200), base });
// Содержимое записей проверяется целиком вместе с остальным пространством, здесь — только вид набора.
const once = (ids: string[]) => new Set(ids).size === ids.length;
const bodySchema = z.strictObject({ expectedOwnerId: z.string().uuid(), changes: z.strictObject({
  worlds: z.array(z.strictObject({ base, world: record })).max(100),
  factories: z.array(z.strictObject({ base, factory: record })).max(500),
  removedWorlds: z.array(removed).max(100), removedFactories: z.array(removed).max(500),
  locale: z.string().min(1).max(35).optional(),
}).refine(changes => once([...changes.worlds.map(c => c.world.id), ...changes.removedWorlds.map(r => r.id)])
  && once([...changes.factories.map(c => c.factory.id), ...changes.removedFactories.map(r => r.id)])) });
export function checkWorkspace(workspace: Workspace): Workspace {
  const parsed = parseWorkspace(workspace, value => requirePlannerObjective(parseCatalogPlan(value, catalog)));
  validateWorkspaceCatalog(parsed, catalog);
  return parsed;
}
export function registerWorldRoutes(app: FastifyInstance, db: DatabaseSync) {
  app.register(async routes => {
    routes.addHook('preHandler', async (request, reply) => {
      if (!request.user) return reply.code(401).send(apiError('api.worldsLoginRequired'));
    });
    routes.get('/api/workspace', async request => ({ ownerId: request.user!.id, ...readWorkspace(db, request.user!.id, catalog.version) }));
    // Страница прежней версии пишет пространство целиком и стёрла бы записи; этот код и текст она умеет показать.
    routes.put('/api/workspace', { bodyLimit: 8 * 1024 * 1024 }, async (_request, reply) => reply.code(409).send(apiError('api.workspaceConflict')));
    routes.post('/api/workspace/changes', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
      const body = bodySchema.parse(request.body);
      const ownerId = request.user!.id;
      if (body.expectedOwnerId !== ownerId) return reply.code(409).send(apiError('api.ownerChanged'));
      let result;
      try {
        result = writeChanges(db, ownerId, body.changes as unknown as WorkspaceChanges, { now: new Date().toISOString(), catalogVersion: catalog.version, check: checkWorkspace });
      } catch (error) {
        // Сбой хранилища — не отказ проверки: клиент не должен принять его за недопустимый план.
        if (!(error instanceof DomainError) && !(error instanceof ZodError)) throw error;
        return reply.code(400).send(rejection(error, 'api.invalidWorkspace'));
      }
      if (result.kind === 'conflict') return reply.code(409).send({ ...apiError('api.recordConflict'), ids: result.ids });
      return { ownerId, revisions: result.revisions, savedAt: result.savedAt };
    });
  });
}
