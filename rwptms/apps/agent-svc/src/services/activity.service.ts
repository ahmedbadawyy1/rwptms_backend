import { Injectable } from '@nestjs/common';

const SENSITIVE_PATTERNS = [
  { pattern: /password|token|secret|api.?key/gi, replacement: '[REDACTED]' },
  { pattern: /\b\d{16}\b/g, replacement: '[CARD]' },
];

const MAX_ACTIVE_TAB_URL = 2048;

@Injectable()
export class ActivityService {
  /**
   * Sanitize optional browser tab URL: length cap, block dangerous schemes, light redaction.
   */
  sanitizeActiveTabUrl(url: string | null | undefined): string | null {
    if (url == null || url === '') return null;
    const t = url.trim().slice(0, MAX_ACTIVE_TAB_URL);
    const lower = t.slice(0, 12).toLowerCase();
    if (
      lower.startsWith('javascript:') ||
      lower.startsWith('data:') ||
      lower.startsWith('vbscript:')
    ) {
      return null;
    }
    let result = t;
    for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
      result = result.replace(pattern, replacement);
    }
    return result.trim() || null;
  }

  /**
   * Sanitize window title by redacting sensitive patterns.
   * Returns cleaned string or null if entirely sensitive.
   */
  sanitizeWindowTitle(title: string | null | undefined): string | null {
    if (title == null || title === '') return null;
    let result = title;
    for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
      result = result.replace(pattern, replacement);
    }
    return result.trim() || null;
  }
}
