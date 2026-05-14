import { createHash, createSign } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { sevdeskUploadFileBytes, type VoucherFileUploadResponse } from "../api.js";

const VOUCHER_UPLOAD_ENDPOINT = "/Voucher/Factory/uploadTempFile";
const DEFAULT_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_URL_REDIRECTS = 3;
const URL_FETCH_TIMEOUT_MS = 20_000;
const GMAIL_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";
const DEFAULT_GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const allowedMimeTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);

export type AllowedAttachmentMimeType = "application/pdf" | "image/jpeg" | "image/png";

export interface AttachmentUploadResult extends VoucherFileUploadResponse {
  originalFileName: string;
  mimeType: AllowedAttachmentMimeType;
  size: number;
  sha256: string;
}

export type AttachmentSourceInput =
  | {
      source: "base64";
      fileContent: string;
      fileName: string;
      mimeType?: string;
      expectedSize?: number;
    }
  | {
      source: "url";
      sourceUrl: string;
      fileName?: string;
      expectedMimeType?: string;
      expectedSize?: number;
    }
  | {
      source: "gmail";
      messageId: string;
      attachmentId: string;
      fileName?: string;
      mimeType?: string;
      expectedSize?: number;
    };

export class AttachmentError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(`${code}: ${message}`);
    this.name = "AttachmentError";
  }
}

interface PreparedAttachment {
  bytes: Buffer;
  fileName: string;
  mimeType: AllowedAttachmentMimeType;
  size: number;
  sha256: string;
}

interface GmailAuthConfig {
  serviceAccountEmail: string;
  privateKey: string;
  subject: string;
  scope: string;
}

interface GmailTokenCache {
  key: string;
  token: string;
  expiresAt: number;
}

let gmailTokenCache: GmailTokenCache | undefined;

export async function uploadVoucherAttachmentFromBase64(params: {
  fileContent: string;
  fileName: string;
  mimeType?: string;
  expectedSize?: number;
}): Promise<AttachmentUploadResult> {
  const bytes = decodeBase64(params.fileContent);
  const prepared = prepareAttachment({
    bytes,
    fileName: params.fileName,
    contentType: params.mimeType,
    expectedMimeType: params.mimeType,
    expectedSize: params.expectedSize,
  });

  return uploadPreparedAttachment(prepared);
}

export async function uploadVoucherAttachmentFromUrl(params: {
  sourceUrl: string;
  fileName?: string;
  expectedMimeType?: string;
  expectedSize?: number;
}): Promise<AttachmentUploadResult> {
  const downloaded = await fetchUrlBytes(params.sourceUrl);
  const prepared = prepareAttachment({
    bytes: downloaded.bytes,
    fileName: params.fileName || fileNameFromUrl(downloaded.finalUrl) || "voucher-attachment",
    contentType: downloaded.contentType,
    expectedMimeType: params.expectedMimeType,
    expectedSize: params.expectedSize,
  });

  return uploadPreparedAttachment(prepared);
}

export async function uploadVoucherAttachmentFromGmail(params: {
  messageId: string;
  attachmentId: string;
  fileName?: string;
  mimeType?: string;
  expectedSize?: number;
}): Promise<AttachmentUploadResult> {
  const attachment = await fetchGmailAttachment(params.messageId, params.attachmentId);
  const expectedSize = params.expectedSize ?? attachment.size;
  const prepared = prepareAttachment({
    bytes: attachment.bytes,
    fileName: params.fileName || "gmail-attachment",
    contentType: params.mimeType,
    expectedMimeType: params.mimeType,
    expectedSize,
  });

  return uploadPreparedAttachment(prepared);
}

export async function uploadVoucherAttachmentFromSource(
  attachment: AttachmentSourceInput
): Promise<AttachmentUploadResult> {
  if (attachment.source === "base64") {
    return uploadVoucherAttachmentFromBase64(attachment);
  }
  if (attachment.source === "url") {
    return uploadVoucherAttachmentFromUrl(attachment);
  }
  return uploadVoucherAttachmentFromGmail(attachment);
}

function decodeBase64(fileContent: string): Buffer {
  const normalized = fileContent.replace(/\s/g, "");
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    throw new AttachmentError("INVALID_BASE64", "fileContent must be valid base64-encoded file bytes");
  }

  return Buffer.from(normalized, "base64");
}

function prepareAttachment(params: {
  bytes: Buffer;
  fileName: string;
  contentType?: string | null;
  expectedMimeType?: string;
  expectedSize?: number;
}): PreparedAttachment {
  if (params.bytes.length === 0) {
    throw new AttachmentError("EMPTY_FILE", "Attachment is empty");
  }

  const maxBytes = getMaxAttachmentBytes();
  if (params.bytes.length > maxBytes) {
    throw new AttachmentError("FILE_TOO_LARGE", `Attachment is ${params.bytes.length} bytes; maximum is ${maxBytes} bytes`);
  }

  if (params.expectedSize !== undefined && params.bytes.length !== params.expectedSize) {
    throw new AttachmentError("FILE_SIZE_MISMATCH", `Attachment is ${params.bytes.length} bytes; expected ${params.expectedSize} bytes`);
  }

  const detectedMimeType = detectMimeType(params.bytes);
  const headerMimeType = normalizeMimeType(params.contentType);
  const expectedMimeType = normalizeMimeType(params.expectedMimeType);
  const extensionMimeType = mimeTypeFromFileName(params.fileName);
  const mimeType = detectedMimeType || headerMimeType || extensionMimeType;

  if (!mimeType || !allowedMimeTypes.has(mimeType)) {
    throw new AttachmentError("UNSUPPORTED_MIME", "Only PDF, JPEG, and PNG voucher attachments are supported");
  }

  if (!detectedMimeType) {
    throw new AttachmentError("UNSUPPORTED_MIME", "Attachment bytes do not look like a PDF, JPEG, or PNG file");
  }

  if (headerMimeType && headerMimeType !== detectedMimeType) {
    throw new AttachmentError("UNSUPPORTED_MIME", `Content-Type ${headerMimeType} does not match detected ${detectedMimeType}`);
  }

  if (expectedMimeType && expectedMimeType !== detectedMimeType) {
    throw new AttachmentError("UNSUPPORTED_MIME", `Expected ${expectedMimeType}, detected ${detectedMimeType}`);
  }

  return {
    bytes: params.bytes,
    fileName: normalizeFileName(params.fileName, detectedMimeType),
    mimeType: detectedMimeType,
    size: params.bytes.length,
    sha256: createHash("sha256").update(params.bytes).digest("hex"),
  };
}

async function uploadPreparedAttachment(prepared: PreparedAttachment): Promise<AttachmentUploadResult> {
  try {
    const uploaded = await sevdeskUploadFileBytes(
      VOUCHER_UPLOAD_ENDPOINT,
      prepared.bytes,
      prepared.fileName,
      prepared.mimeType
    );

    return {
      ...uploaded,
      originalFileName: prepared.fileName,
      mimeType: normalizeMimeType(uploaded.mimeType) || prepared.mimeType,
      size: prepared.size,
      sha256: prepared.sha256,
      contentHash: uploaded.contentHash || prepared.sha256,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AttachmentError("SEVDESK_UPLOAD_FAILED", message);
  }
}

function getMaxAttachmentBytes(): number {
  const configured = process.env.VOUCHER_ATTACHMENT_MAX_BYTES;
  if (!configured) return DEFAULT_MAX_ATTACHMENT_BYTES;

  const parsed = Number.parseInt(configured, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_MAX_ATTACHMENT_BYTES;
  }

  return parsed;
}

function detectMimeType(bytes: Buffer): AllowedAttachmentMimeType | undefined {
  if (bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) {
    return "application/pdf";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  return undefined;
}

function normalizeMimeType(mimeType: string | null | undefined): AllowedAttachmentMimeType | undefined {
  if (!mimeType) return undefined;
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase();
  if (normalized === "application/pdf" || normalized === "image/jpeg" || normalized === "image/png") {
    return normalized;
  }
  if (normalized === "image/jpg") return "image/jpeg";
  return undefined;
}

function mimeTypeFromFileName(fileName: string): AllowedAttachmentMimeType | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  return undefined;
}

function extensionForMimeType(mimeType: AllowedAttachmentMimeType): string {
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/jpeg") return ".jpg";
  return ".png";
}

function normalizeFileName(fileName: string, mimeType: AllowedAttachmentMimeType): string {
  const fallback = `voucher-attachment${extensionForMimeType(mimeType)}`;
  const cleaned = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const safeName = cleaned || fallback;
  if (mimeTypeFromFileName(safeName)) {
    return safeName.slice(0, 180);
  }

  return `${safeName.slice(0, 170)}${extensionForMimeType(mimeType)}`;
}

function fileNameFromUrl(url: string): string | undefined {
  const pathname = new URL(url).pathname;
  const name = pathname.split("/").filter(Boolean).pop();
  return name ? decodeURIComponent(name) : undefined;
}

async function fetchUrlBytes(sourceUrl: string): Promise<{ bytes: Buffer; contentType: string | null; finalUrl: string }> {
  let currentUrl = parseHttpsUrl(sourceUrl);

  for (let redirectCount = 0; redirectCount <= MAX_URL_REDIRECTS; redirectCount++) {
    await assertPublicHttpsUrl(currentUrl);

    let response: Response;
    try {
      response = await fetch(currentUrl.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(URL_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new AttachmentError("URL_FETCH_FAILED", message);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new AttachmentError("URL_FETCH_FAILED", `Redirect from ${currentUrl.origin} did not include a Location header`);
      }
      if (redirectCount === MAX_URL_REDIRECTS) {
        throw new AttachmentError("URL_FETCH_FAILED", `Too many redirects; maximum is ${MAX_URL_REDIRECTS}`);
      }
      currentUrl = parseHttpsUrl(new URL(location, currentUrl).toString());
      continue;
    }

    if (!response.ok) {
      throw new AttachmentError("URL_FETCH_FAILED", `GET ${currentUrl.origin}${currentUrl.pathname} failed with HTTP ${response.status}`);
    }

    const contentLength = response.headers.get("content-length");
    const maxBytes = getMaxAttachmentBytes();
    if (contentLength && Number.parseInt(contentLength, 10) > maxBytes) {
      throw new AttachmentError("FILE_TOO_LARGE", `Attachment is larger than ${maxBytes} bytes`);
    }

    return {
      bytes: await readResponseBytes(response, maxBytes),
      contentType: response.headers.get("content-type"),
      finalUrl: currentUrl.toString(),
    };
  }

  throw new AttachmentError("URL_FETCH_FAILED", `Too many redirects; maximum is ${MAX_URL_REDIRECTS}`);
}

function parseHttpsUrl(sourceUrl: string): URL {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    throw new AttachmentError("URL_FETCH_FAILED", "sourceUrl must be a valid HTTPS URL");
  }

  if (url.protocol !== "https:") {
    throw new AttachmentError("URL_FETCH_FAILED", "Only HTTPS source URLs are supported");
  }

  if (url.username || url.password) {
    throw new AttachmentError("URL_FETCH_FAILED", "Credentials in source URLs are not supported");
  }

  return url;
}

async function assertPublicHttpsUrl(url: URL): Promise<void> {
  const hostname = url.hostname;
  const records = await lookup(hostname, { all: true, verbatim: true }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new AttachmentError("URL_FETCH_FAILED", `Could not resolve ${hostname}: ${message}`);
  });

  if (records.length === 0) {
    throw new AttachmentError("URL_FETCH_FAILED", `Could not resolve ${hostname}`);
  }

  for (const record of records) {
    if (!isPublicIp(record.address)) {
      throw new AttachmentError("URL_FETCH_FAILED", `Resolved address for ${hostname} is not publicly reachable`);
    }
  }
}

function isPublicIp(address: string): boolean {
  if (address.startsWith("::ffff:")) {
    return isPublicIp(address.slice(7));
  }

  if (isIP(address) === 4) {
    const parts = address.split(".").map((part) => Number.parseInt(part, 10));
    const [first, second] = parts;

    if (first === 10 || first === 127 || first === 0) return false;
    if (first === 169 && second === 254) return false;
    if (first === 172 && second >= 16 && second <= 31) return false;
    if (first === 192 && second === 168) return false;
    if (first === 100 && second >= 64 && second <= 127) return false;
    if (first === 192 && second === 0) return false;
    if (first === 198 && (second === 18 || second === 19)) return false;
    if (first === 224 || first >= 240) return false;

    return true;
  }

  if (isIP(address) === 6) {
    const normalized = address.toLowerCase();
    if (normalized === "::" || normalized === "::1") return false;
    if (normalized.startsWith("fe80:")) return false;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return false;
    if (normalized.startsWith("2001:db8")) return false;
    return true;
  }

  return false;
}

async function readResponseBytes(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    received += value.byteLength;
    if (received > maxBytes) {
      throw new AttachmentError("FILE_TOO_LARGE", `Attachment is larger than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks);
}

async function fetchGmailAttachment(
  messageId: string,
  attachmentId: string
): Promise<{ bytes: Buffer; size?: number }> {
  const authConfig = loadGmailAuthConfig();
  const token = await getGmailAccessToken(authConfig);
  const url = `${GMAIL_API_BASE}/users/${encodeURIComponent(authConfig.subject)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 401 || response.status === 403) {
    const errorText = await response.text();
    throw new AttachmentError("GMAIL_AUTH_FAILED", errorText || response.statusText);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new AttachmentError("GMAIL_ATTACHMENT_FETCH_FAILED", errorText || response.statusText);
  }

  const data = await response.json() as { data?: string; size?: number };
  if (!data.data) {
    throw new AttachmentError("GMAIL_ATTACHMENT_FETCH_FAILED", "Gmail attachment response did not include data");
  }

  return { bytes: decodeBase64Url(data.data), size: data.size };
}

function loadGmailAuthConfig(): GmailAuthConfig {
  const subject = process.env.GOOGLE_WORKSPACE_SUBJECT;
  if (!subject) {
    throw new AttachmentError("GMAIL_AUTH_FAILED", "GOOGLE_WORKSPACE_SUBJECT is required for Gmail attachment uploads");
  }

  const keyJson = parseServiceAccountKeyJson(process.env.GOOGLE_SERVICE_ACCOUNT_KEY_JSON);
  const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || keyJson?.client_email;
  const privateKey = normalizePrivateKey(process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || keyJson?.private_key);
  const scope = process.env.GOOGLE_GMAIL_SCOPES || DEFAULT_GMAIL_SCOPE;

  if (!serviceAccountEmail || !privateKey) {
    throw new AttachmentError("GMAIL_AUTH_FAILED", "Google service account email and private key are required for Gmail attachment uploads");
  }

  return { serviceAccountEmail, privateKey, subject, scope };
}

function parseServiceAccountKeyJson(keyJson: string | undefined): { client_email?: string; private_key?: string } | undefined {
  if (!keyJson) return undefined;

  try {
    return JSON.parse(keyJson) as { client_email?: string; private_key?: string };
  } catch {
    throw new AttachmentError("GMAIL_AUTH_FAILED", "GOOGLE_SERVICE_ACCOUNT_KEY_JSON is not valid JSON");
  }
}

function normalizePrivateKey(privateKey: string | undefined): string | undefined {
  return privateKey?.replace(/\\n/g, "\n");
}

async function getGmailAccessToken(config: GmailAuthConfig): Promise<string> {
  const cacheKey = `${config.serviceAccountEmail}:${config.subject}:${config.scope}`;
  if (gmailTokenCache?.key === cacheKey && gmailTokenCache.expiresAt > Date.now() + 60_000) {
    return gmailTokenCache.token;
  }

  const assertion = createServiceAccountJwt(config);
  const response = await fetch(GMAIL_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new AttachmentError("GMAIL_AUTH_FAILED", errorText || response.statusText);
  }

  const data = await response.json() as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new AttachmentError("GMAIL_AUTH_FAILED", "Google token response did not include an access token");
  }

  gmailTokenCache = {
    key: cacheKey,
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };

  return data.access_token;
}

function createServiceAccountJwt(config: GmailAuthConfig): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64UrlJson({
    iss: config.serviceAccountEmail,
    sub: config.subject,
    scope: config.scope,
    aud: GMAIL_TOKEN_URL,
    iat: now,
    exp: now + 3600,
  });
  const unsignedJwt = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  const signature = signer.sign(config.privateKey).toString("base64url");
  return `${unsignedJwt}.${signature}`;
}

function base64UrlJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeBase64Url(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}