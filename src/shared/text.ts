const textEncoder = new TextEncoder();

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function utf8Bytes(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function jsonUtf8Bytes(value: unknown): number {
  return utf8Bytes(JSON.stringify(value));
}

export function truncateUtf8(text: string, maxBytes: number, suffix = '…'): string {
  const bytes = textEncoder.encode(text);
  if (bytes.byteLength <= maxBytes) {
    return text;
  }
  const suffixBytes = utf8Bytes(suffix);
  const useSuffix = suffixBytes < maxBytes;
  const limit = useSuffix ? maxBytes - suffixBytes : maxBytes;
  if (limit <= 0) {
    return '';
  }
  const prefix = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, limit), {
    stream: true,
  });
  return useSuffix ? `${prefix}${suffix}` : prefix;
}

export function sliceSafe(text: string, maxLength: number): string {
  if (maxLength <= 0) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }
  let end = maxLength;
  if (isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))) {
    end--;
  }
  return text.slice(0, end);
}
