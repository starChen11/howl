import { LocalCatalogSchema } from '@shared/local-ai';
import {
  StudioLibrarySchema,
  StudioProgressSchema,
  ReelSchema,
  type StudioRequest,
  type DubRequest,
  type Viewpoint,
} from '@shared/studio';

async function read<T>(
  path: string,
  schema: { parse: (raw: unknown) => T },
  options?: RequestInit,
) {
  const result = await fetch(path, options);
  const data: unknown = await result.json();
  if (!result.ok)
    throw new Error(
      typeof data === 'object' && data && 'message' in data && typeof data.message === 'string'
        ? data.message
        : '暂时无法读取影片',
    );
  return schema.parse(data);
}
const root = '/api/studio';
export const library = (signal: AbortSignal) => read(root, StudioLibrarySchema, { signal });
export const catalog = (signal: AbortSignal) =>
  read('/api/local-models', LocalCatalogSchema, { signal });
export const submit = (request: StudioRequest) =>
  read(root, StudioProgressSchema, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
export const cancel = (id: string) =>
  read(root + '/' + id + '/cancel', StudioProgressSchema, { method: 'POST' });
export const recordVoices = (id: string, request: DubRequest) =>
  read(root + '/' + id + '/dub', StudioProgressSchema, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  });
export const reelPath = (id: string, view: Viewpoint, part: 'game' | 'review') =>
  [root, id, view, part].join('/');
export const loadReel = (path: string, signal: AbortSignal) => read(path, ReelSchema, { signal });
