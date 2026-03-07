import { Injectable } from '@nestjs/common';

const SENSITIVE_PATTERNS = [
  { pattern: /password|token|secret|api.?key/gi, replacement: '[REDACTED]' },
  { pattern: /\b\d{16}\b/g, replacement: '[CARD]' },
];

@Injectable()
export class ActivityService {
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
