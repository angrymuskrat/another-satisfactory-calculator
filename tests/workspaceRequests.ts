import type { FastifyInstance } from 'fastify';
import { diffWorkspace } from '../packages/domain/workspaceChanges';
import type { Workspace } from '../packages/domain/worlds';

export const readStored = async (instance: FastifyInstance, cookie: string) => (await instance.inject({ url: '/api/workspace', headers: { cookie } })).json();
export const changesRequest = (cookie: string, ownerId: string, changes: unknown) =>
  ({ method: 'POST', url: '/api/workspace/changes', headers: { cookie }, payload: { expectedOwnerId: ownerId, changes } }) as const;
/** Записывает разницу между сохранённым пространством и `after`, как это делает клиент. */
export async function saveWorkspace(instance: FastifyInstance, cookie: string, after: Workspace) {
  const stored = await readStored(instance, cookie);
  return instance.inject(changesRequest(cookie, stored.ownerId, diffWorkspace(stored.workspace, after, stored.revisions)));
}
