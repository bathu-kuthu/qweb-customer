/**
 * Static JSON Catalog Snapshot loader with ETag revalidation + IndexedDB persistence.
 *
 * When `VITE_CATALOG_CDN_URL` (e.g. a Cloudflare R2 / Pages public JSON file updated by
 * the `publish-catalog-snapshot` Edge Function) is configured, Quickora reads catalog data
 * at ₹0 Supabase egress with 304 Not Modified revalidation.
 *
 * When `VITE_CATALOG_CDN_URL` is not configured, exposes lightweight IndexedDB cache helpers
 * used by CatalogService and GroceryCatalogService to avoid repeat Supabase queries across reloads.
 */

import { idbGet, idbGetEntry, idbSet } from '../utils/idbCache';

export interface StaticCatalogSnapshot {
  version: string;
  generatedAt: string;
  stores?: any[];
  categories?: any[];
  catalogItems?: any[];
  promotions?: any[];
  feeConfig?: any[];
  localPois?: any[];
}

const SNAPSHOT_IDB_KEY = 'qkr_cdn_catalog_snapshot_v1';
const SNAPSHOT_TTL_MS = 10 * 60 * 1000; // Revalidate CDN ETag at most once every 10 min

let _memSnapshot: { data: StaticCatalogSnapshot; ts: number } | null = null;
let _inFlightCdn: Promise<StaticCatalogSnapshot | null> | null = null;

export function getCatalogCdnUrl(): string {
  return String(import.meta.env.VITE_CATALOG_CDN_URL || '').trim();
}

export async function fetchStaticCatalogSnapshot(
  forceRevalidate = false
): Promise<StaticCatalogSnapshot | null> {
  const cdnUrl = getCatalogCdnUrl();
  if (!cdnUrl) return null;

  if (!forceRevalidate && _memSnapshot && Date.now() - _memSnapshot.ts < SNAPSHOT_TTL_MS) {
    return _memSnapshot.data;
  }

  if (!forceRevalidate && _inFlightCdn) {
    return _inFlightCdn;
  }

  const task = (async (): Promise<StaticCatalogSnapshot | null> => {
    try {
      const cached = await idbGetEntry<StaticCatalogSnapshot>(SNAPSHOT_IDB_KEY);
      if (!forceRevalidate && cached && Date.now() - cached.ts < SNAPSHOT_TTL_MS) {
        _memSnapshot = { data: cached.value, ts: cached.ts };
        return cached.value;
      }

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (cached?.etag) {
        headers['If-None-Match'] = cached.etag;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(cdnUrl, { headers, signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.status === 304 && cached?.value) {
        await idbSet(SNAPSHOT_IDB_KEY, cached.value, cached.etag);
        _memSnapshot = { data: cached.value, ts: Date.now() };
        return cached.value;
      }

      if (!res.ok) {
        return cached?.value ?? null;
      }

      const json = (await res.json()) as StaticCatalogSnapshot;
      if (json && typeof json === 'object') {
        const etag = res.headers.get('etag') || json.version || undefined;
        await idbSet(SNAPSHOT_IDB_KEY, json, etag);
        _memSnapshot = { data: json, ts: Date.now() };
        return json;
      }
      return cached?.value ?? null;
    } catch {
      const fallback = await idbGet<StaticCatalogSnapshot>(SNAPSHOT_IDB_KEY, 30 * 24 * 60 * 60 * 1000);
      if (fallback) {
        _memSnapshot = { data: fallback, ts: Date.now() };
      }
      return fallback;
    } finally {
      _inFlightCdn = null;
    }
  })();

  if (!forceRevalidate) {
    _inFlightCdn = task;
  }
  return task;
}

export async function readIdbCatalog<T>(key: string, maxAgeMs: number): Promise<T | null> {
  return idbGet<T>(key, maxAgeMs);
}

export async function writeIdbCatalog<T>(key: string, data: T): Promise<void> {
  return idbSet<T>(key, data);
}

