import { createHash } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const revisionPattern = /^[a-f0-9]{64}$/;
export const privateCache = 'private, no-store';

export const media = {
  video: { file: 'video.mp4', type: 'video/mp4', max: 5 * 1024 ** 3 - 5 * 1024 ** 2 },
  cover: { file: 'cover.jpg', type: 'image/jpeg', max: 512 * 1024 },
} as const;
export type Media = keyof typeof media;

interface Publication {
  revision: string;
  name: string;
  expiresAt: string | null;
}

export interface Pending extends Publication {
  videoBytes: number;
  coverBytes: number;
  uploadUntil: number;
}

export interface Order {
  status: 'open' | 'revoked' | 'deleted';
  current?: Publication;
  pending?: Pending;
  uploadsValidUntil?: number;
}

export const orderId = (token: string) => createHash('sha256').update(token).digest('hex');
const orderKey = (id: string) => `orders/${id}.json`;
export const mediaPrefix = (id: string) => `media/${id}/`;
export const mediaKey = (id: string, revision: string, kind: Media) =>
  `${mediaPrefix(id)}${revision}/${media[kind].file}`;

let storage: { client: S3Client; bucket: string } | undefined;

export function getStorage() {
  if (storage) return storage;
  const { R2_ACCOUNT_ID, R2_BUCKET, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ENDPOINT } = process.env;
  const bucket = R2_BUCKET?.trim() || R2_BUCKET_NAME?.trim();
  const endpoint = R2_ENDPOINT || (R2_ACCOUNT_ID && `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
  if (!endpoint || !bucket || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error('Storage configuration missing');
  }

  storage = {
    bucket,
    client: new S3Client({
      endpoint,
      region: 'auto',
      forcePathStyle: true,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
  return storage;
}

export function httpStatus(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } } | undefined)?.$metadata?.httpStatusCode;
}

export async function readOrder(id: string): Promise<{ order: Order; etag: string } | null> {
  const { client, bucket } = getStorage();
  try {
    const { Body, ETag } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: orderKey(id) }));
    if (!Body || !ETag) throw new Error('Invalid record');
    const order = JSON.parse(await Body.transformToString()) as Order;
    return { order, etag: ETag };
  } catch (error) {
    if (httpStatus(error) === 404) return null;
    throw error;
  }
}

export async function writeOrder(id: string, order: Order, etag?: string) {
  const { client, bucket } = getStorage();
  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: orderKey(id),
    Body: JSON.stringify(order),
    ContentType: 'application/json',
    CacheControl: privateCache,
    ...(etag ? { IfMatch: etag } : { IfNoneMatch: '*' }),
  }));
}

export const privateHeaders = {
  'Cache-Control': privateCache,
  'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
  'Referrer-Policy': 'no-referrer',
};

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: privateHeaders });
}
