import { createHash, timingSafeEqual } from 'node:crypto';
import type { Config } from '@netlify/functions';
import { DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  getStorage, httpStatus, json, media, mediaKey, mediaPrefix, orderId,
  privateCache, readOrder, revisionPattern, tokenPattern, writeOrder,
} from './lib/storage.ts';
import type { Media, Pending } from './lib/storage.ts';

const uploadSeconds = 15 * 60;
const uploadKinds = ['video', 'cover'] as const;

class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function authorized(request: Request, secret: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`));
}

function pendingFrom(body: Record<string, unknown>, revision: string): Pending {
  const { name, expiresAt, videoBytes, coverBytes } = body;
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 64 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new RequestError(400, 'Укажите имя длиной от 1 до 64 символов.');
  }
  if (expiresAt !== null && (typeof expiresAt !== 'string' || expiresAt.length > 32 ||
    !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())) {
    throw new RequestError(400, 'Укажите дату окончания в будущем.');
  }
  if (typeof videoBytes !== 'number' || typeof coverBytes !== 'number' ||
    !Number.isSafeInteger(videoBytes) || videoBytes < 1 || videoBytes > media.video.max ||
    !Number.isSafeInteger(coverBytes) || coverBytes < 1 || coverBytes > media.cover.max) {
    throw new RequestError(400, 'Размер видео или обложки превышает допустимый.');
  }
  return { revision, name: name.trim(), expiresAt, videoBytes, coverBytes, uploadUntil: Date.now() + uploadSeconds * 1000 };
}

async function uploadLinks(id: string, pending: Pending) {
  const { client, bucket } = getStorage();
  const expiresIn = Math.floor((pending.uploadUntil - Date.now()) / 1000);
  if (expiresIn < 1) throw new RequestError(409, 'Время загрузки истекло. Повторите публикацию.');
  const links = await Promise.all(uploadKinds.map(async kind => {
    const type = media[kind].type;
    const url = await getSignedUrl(client, new PutObjectCommand({
      Bucket: bucket,
      Key: mediaKey(id, pending.revision, kind),
      ContentType: type,
      ContentLength: bytes(pending, kind),
      IfNoneMatch: '*',
      CacheControl: privateCache,
    }), { expiresIn, signableHeaders: new Set(['content-type', 'cache-control', 'if-none-match', 'content-length']) });
    return { url, headers: { 'Content-Type': type, 'If-None-Match': '*', 'Cache-Control': privateCache } };
  }));
  return { video: links[0], cover: links[1] };
}

function bytes(pending: Pending, kind: Media) {
  return kind === 'video' ? pending.videoBytes : pending.coverBytes;
}

async function verifyUploads(id: string, pending: Pending) {
  const { client, bucket } = getStorage();
  await Promise.all(uploadKinds.map(async kind => {
    const head = await client.send(new HeadObjectCommand({
      Bucket: bucket, Key: mediaKey(id, pending.revision, kind),
    })).catch((error: unknown) => {
      if (httpStatus(error) === 404) throw new RequestError(409, 'Загрузка ещё не завершена.');
      throw error;
    });
    if (head.ContentLength !== bytes(pending, kind) || head.ContentType !== media[kind].type) {
      throw new RequestError(409, 'Размер или тип загруженного файла отличается от ожидаемого.');
    }
  }));
}

async function purgeMedia(id: string) {
  const { client, bucket } = getStorage();
  const { Contents, IsTruncated } = await client.send(new ListObjectsV2Command({
    Bucket: bucket, Prefix: mediaPrefix(id), MaxKeys: 40,
  }));
  const keys = (Contents ?? []).flatMap(object => object.Key ? [object.Key] : []);
  for (let offset = 0; offset < keys.length; offset += 8) {
    await Promise.all(keys.slice(offset, offset + 8).map(Key =>
      client.send(new DeleteObjectCommand({ Bucket: bucket, Key }))));
  }
  return !IsTruncated;
}

export default async function publish(request: Request) {
  if (request.method !== 'POST') return json({ error: 'Метод недоступен.' }, 405);
  const secret = process.env.PUBLISH_API_KEY;
  if (!secret || secret.length < 32) return json({ error: 'Публикация недоступна.' }, 503);
  if (!authorized(request, secret)) return json({ error: 'Нет доступа.' }, 401);

  try {
    const raw = await request.text();
    if (raw.length > 4096) throw new RequestError(413, 'Слишком большой запрос.');
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    } catch {
      throw new RequestError(400, 'Ожидается JSON-объект.');
    }
    const { token, action, revision } = body;
    if (typeof token !== 'string' || !tokenPattern.test(token)) throw new RequestError(400, 'Неверный токен.');
    if (action !== 'prepare' && action !== 'publish' && action !== 'revoke' && action !== 'delete') {
      throw new RequestError(400, 'Неизвестная операция.');
    }

    const id = orderId(token);
    const record = await readOrder(id);
    const order = record?.order;

    if (action === 'delete') {
      const deleteAfter = order?.uploadsValidUntil ?? 0;
      if (order?.status !== 'deleted') {
        // Keep only a tombstone so interrupted publishers cannot reuse a deleted token.
        await writeOrder(id, { status: 'deleted', uploadsValidUntil: deleteAfter }, record?.etag);
      }
      if (deleteAfter > Date.now()) {
        return json({ status: 'deleting', retryAt: new Date(deleteAfter).toISOString() }, 202);
      }
      const done = await purgeMedia(id);
      return json({ status: done ? 'deleted' : 'deleting' }, done ? 200 : 202);
    }

    if (action === 'revoke') {
      if (!record) throw new RequestError(404, 'Заказ не найден.');
      if (record.order.status === 'open') await writeOrder(id, { ...record.order, status: 'revoked' }, record.etag);
      return json({ status: record.order.status === 'deleted' ? 'deleted' : 'revoked' });
    }

    if (order && order.status !== 'open') throw new RequestError(409, 'Эта ссылка отозвана или удалена.');
    if (typeof revision !== 'string' || !revisionPattern.test(revision)) throw new RequestError(400, 'Неверная версия.');
    const path = `/v/${token}`;
    if (order?.current?.revision === revision) return json({ status: 'published', path });

    if (action === 'prepare') {
      const pending = pendingFrom(body, revision);
      const previous = order?.pending;
      if (previous && previous.uploadUntil > Date.now() + 1000) {
        if (previous.revision !== pending.revision) {
          throw new RequestError(409, 'Другая версия ещё загружается. Повторите через несколько минут.');
        }
        return json({ status: 'ready', uploads: await uploadLinks(id, previous) });
      }
      await writeOrder(id, { status: 'open', current: order?.current, pending, uploadsValidUntil: pending.uploadUntil }, record?.etag);
      return json({ status: 'ready', uploads: await uploadLinks(id, pending) });
    }

    const pending = record?.order.pending;
    if (!record || !pending || pending.revision !== revision) {
      throw new RequestError(409, 'Подготовка этой версии больше не действует. Повторите публикацию.');
    }
    if (pending.expiresAt && Date.parse(pending.expiresAt) <= Date.now()) {
      throw new RequestError(409, 'Истёк срок доступности поздравления.');
    }
    await verifyUploads(id, pending);
    await writeOrder(id, {
      status: 'open',
      current: { revision, name: pending.name, expiresAt: pending.expiresAt },
      uploadsValidUntil: order?.uploadsValidUntil,
    }, record.etag);
    return json({ status: 'published', path });
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    const status = httpStatus(error);
    if (status === 412 || status === 409) {
      return json({ error: 'Заказ изменился во время операции. Повторите попытку.' }, 409);
    }
    return json({ error: 'Хранилище недоступно. Повторите попытку позже.' }, 503);
  }
}

export const config: Config = { path: '/api/publish' };
