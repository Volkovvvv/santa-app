import type { Config, Context } from '@netlify/functions';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getStorage, json, mediaKey, orderId, privateHeaders, readOrder, tokenPattern } from './lib/storage.ts';

function unavailable() {
  return json({ error: 'Послание недоступно.' }, 404);
}

export default async function greeting(request: Request, { params }: Context) {
  if (request.method !== 'GET') return json({ error: 'Метод недоступен.' }, 405);
  const { token, mode } = params;
  if (!token || !tokenPattern.test(token) || (mode && mode !== 'play' && mode !== 'download')) {
    return unavailable();
  }

  try {
    const id = orderId(token);
    const record = await readOrder(id);
    const publication = record?.order.current;
    if (record?.order.status !== 'open' || !publication) return unavailable();

    const maxSeconds = mode === 'play' ? 3600 : 600;
    const expiresIn = publication.expiresAt
      ? Math.min(maxSeconds, Math.floor((Date.parse(publication.expiresAt) - Date.now()) / 1000))
      : maxSeconds;
    if (expiresIn < 1) return unavailable();

    const { client, bucket } = getStorage();
    const url = await getSignedUrl(client, new GetObjectCommand({
      Bucket: bucket,
      Key: mediaKey(id, publication.revision, mode ? 'video' : 'cover'),
      ...(mode === 'download' ? {
        ResponseContentDisposition: 'attachment; filename="novogodnee-pozdravlenie.mp4"',
      } : {}),
    }), { expiresIn });

    return mode
      ? new Response(null, { status: 302, headers: { ...privateHeaders, Location: url } })
      : json({ name: publication.name, coverUrl: url });
  } catch {
    return json({ error: 'Не удалось открыть послание. Попробуйте позже.' }, 503);
  }
}

export const config: Config = { path: ['/api/greeting/:token', '/api/greeting/:token/:mode'] };
