import type { ApiErrorBody, PaginatedProducts, PaginatedSellers, SellerRow } from "./types";

function getBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_URL;
  if (!url) {
    throw new Error("NEXT_PUBLIC_API_URL is not set");
  }
  return url.replace(/\/$/, "");
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody | undefined;

  constructor(message: string, status: number, body?: ApiErrorBody) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.body = body;
  }
}

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export async function fetchSeller(id: string): Promise<SellerRow> {
  const res = await fetch(`${getBaseUrl()}/sellers/${id}`, {
    next: { revalidate: 30, tags: ["sellers", `seller-${id}`] },
  });
  if (!res.ok) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? res.statusText, res.status, body);
  }
  return parseJson<SellerRow>(res);
}

export type CreateSellerResponse = {
  seller: SellerRow;
  queued: boolean;
  traceId: string;
  message: string;
};

export async function createSeller(body: {
  profileUrl: string;
  name?: string;
}): Promise<CreateSellerResponse> {
  const res = await fetch(`${getBaseUrl()}/sellers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const bodyJson = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(bodyJson?.error.message ?? res.statusText, res.status, bodyJson);
  }
  return parseJson<CreateSellerResponse>(res);
}

export async function fetchSellers(searchParams: URLSearchParams): Promise<PaginatedSellers> {
  const qs = new URLSearchParams(searchParams);
  const res = await fetch(`${getBaseUrl()}/sellers?${qs.toString()}`, {
    next: { revalidate: 30, tags: ["sellers"] },
  });
  if (!res.ok) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? res.statusText, res.status, body);
  }
  return parseJson<PaginatedSellers>(res);
}

export async function deleteSeller(sellerId: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/sellers/${sellerId}`, {
    method: "DELETE",
  });
  if (res.status === 404) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? "Not found", 404, body);
  }
  if (!res.ok) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? res.statusText, res.status, body);
  }
}

export async function queueSellerOnboard(sellerId: string): Promise<{
  queued: boolean;
  traceId: string;
  message: string;
}> {
  const res = await fetch(`${getBaseUrl()}/sellers/${sellerId}/onboard`, {
    method: "POST",
  });
  if (!res.ok) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? res.statusText, res.status, body);
  }
  return parseJson<{ queued: boolean; traceId: string; message: string }>(res);
}

export async function fetchSellerProducts(
  sellerId: string,
  searchParams: URLSearchParams,
): Promise<PaginatedProducts> {
  const qs = new URLSearchParams(searchParams);
  const res = await fetch(`${getBaseUrl()}/sellers/${sellerId}/products?${qs.toString()}`, {
    next: { revalidate: 15, tags: ["sellers", `seller-${sellerId}-products`] },
  });
  if (!res.ok) {
    const body = await parseJson<ApiErrorBody>(res).catch(() => undefined);
    throw new ApiRequestError(body?.error.message ?? res.statusText, res.status, body);
  }
  return parseJson<PaginatedProducts>(res);
}
