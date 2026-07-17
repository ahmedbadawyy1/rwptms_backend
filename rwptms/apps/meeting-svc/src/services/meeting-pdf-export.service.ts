import { Injectable, Logger } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

export interface PdfChatMessage {
  senderLabel: string;
  sentAt: string;
  body: string;
  messageType: string;
  attachmentFileName?: string | null;
  attachmentMimeType?: string | null;
}

export interface BrandedPdfInput {
  title: string;
  subtitle: string;
  meetingTitle: string;
  generatedAt?: Date;
  kind: 'chat' | 'live_doc';
  chatMessages?: PdfChatMessage[];
  liveDocMarkdown?: string;
}

@Injectable()
export class MeetingPdfExportService {
  private readonly logger = new Logger(MeetingPdfExportService.name);
  private logoPngCache: Buffer | null = null;
  private iconPngCache: Buffer | null = null;

  private resolveAsset(...parts: string[]): string | null {
    const candidates = [
      join(process.cwd(), 'uploads', ...parts),
      join(process.cwd(), 'rwptms', 'uploads', ...parts),
      join(__dirname, '..', '..', '..', '..', 'uploads', ...parts),
      join(__dirname, '..', '..', '..', '..', '..', 'uploads', ...parts),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private async loadLogoPng(): Promise<Buffer | null> {
    if (this.logoPngCache) return this.logoPngCache;
    const path = this.resolveAsset(
      'full_logo_Nero_AI_Background_Remover_transparent.webp',
    );
    if (!path) {
      this.logger.warn('Taskio full logo asset not found');
      return null;
    }
    try {
      this.logoPngCache = await sharp(path).png().toBuffer();
      return this.logoPngCache;
    } catch (err) {
      this.logger.warn(`Failed to convert logo: ${(err as Error).message}`);
      return null;
    }
  }

  private async loadIconPng(): Promise<Buffer | null> {
    if (this.iconPngCache) return this.iconPngCache;
    const path = this.resolveAsset('icon_reomvedbackground.png');
    if (!path) {
      this.logger.warn('Taskio icon asset not found');
      return null;
    }
    try {
      this.iconPngCache = readFileSync(path);
      return this.iconPngCache;
    } catch (err) {
      this.logger.warn(`Failed to load icon: ${(err as Error).message}`);
      return null;
    }
  }

  private formatTimestamp(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-GB', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private stripMarkdown(md: string): string {
    return md
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
  }

  async render(input: BrandedPdfInput): Promise<Buffer> {
    const [logo, icon] = await Promise.all([
      this.loadLogoPng(),
      this.loadIconPng(),
    ]);
    const generatedAt = input.generatedAt ?? new Date();

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 56, bottom: 56, left: 48, right: 48 },
        info: {
          Title: input.title,
          Author: 'Taskio',
          Subject: input.subtitle,
          Creator: 'Taskio Meetings',
        },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth =
        doc.page.width - doc.page.margins.left - doc.page.margins.right;
      let y = doc.page.margins.top;

      // Brand header band
      doc.save();
      doc.rect(0, 0, doc.page.width, 92).fill('#0F172A');
      doc.restore();

      if (logo) {
        doc.image(logo, doc.page.margins.left, 18, {
          height: 36,
          fit: [180, 36],
        });
      } else if (icon) {
        doc.image(icon, doc.page.margins.left, 16, { width: 40, height: 40 });
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(18)
          .text('Taskio', doc.page.margins.left + 52, 26);
      } else {
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(18)
          .text('Taskio', doc.page.margins.left, 30);
      }

      doc
        .fillColor('#CBD5E1')
        .font('Helvetica')
        .fontSize(9)
        .text('Meetings · Professional export', doc.page.margins.left, 62, {
          width: pageWidth,
        });

      y = 110;
      doc.y = y;

      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(18)
        .text(input.title, { width: pageWidth });

      doc.moveDown(0.35);
      doc
        .fillColor('#475569')
        .font('Helvetica')
        .fontSize(11)
        .text(input.meetingTitle, { width: pageWidth });

      doc.moveDown(0.2);
      doc
        .fillColor('#64748B')
        .fontSize(9)
        .text(
          `${input.subtitle}  ·  Generated ${generatedAt.toLocaleString('en-GB')}`,
          { width: pageWidth },
        );

      doc.moveDown(0.6);
      doc
        .strokeColor('#E2E8F0')
        .lineWidth(1)
        .moveTo(doc.page.margins.left, doc.y)
        .lineTo(doc.page.width - doc.page.margins.right, doc.y)
        .stroke();
      doc.moveDown(0.8);

      if (input.kind === 'chat') {
        this.renderChat(doc, input.chatMessages ?? [], pageWidth);
      } else {
        this.renderLiveDoc(doc, input.liveDocMarkdown ?? '', pageWidth);
      }

      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const footerY = doc.page.height - 36;
        if (icon) {
          try {
            doc.image(icon, doc.page.margins.left, footerY - 4, {
              width: 14,
              height: 14,
            });
          } catch {
            /* ignore footer icon failures */
          }
        }
        doc
          .fillColor('#94A3B8')
          .font('Helvetica')
          .fontSize(8)
          .text(
            `Taskio  ·  Page ${i - range.start + 1} of ${range.count}`,
            doc.page.margins.left + (icon ? 20 : 0),
            footerY,
            { width: pageWidth - 20, align: 'left' },
          );
      }

      doc.end();
    });
  }

  private ensureSpace(doc: PDFKit.PDFDocument, needed: number) {
    const bottom = doc.page.height - doc.page.margins.bottom - 24;
    if (doc.y + needed > bottom) {
      doc.addPage();
    }
  }

  private renderChat(
    doc: PDFKit.PDFDocument,
    messages: PdfChatMessage[],
    pageWidth: number,
  ) {
    if (!messages.length) {
      doc
        .fillColor('#64748B')
        .font('Helvetica-Oblique')
        .fontSize(11)
        .text('No chat messages were captured for this meeting.');
      return;
    }

    for (const message of messages) {
      this.ensureSpace(doc, 64);
      const isSystem = message.messageType === 'system';
      const isAttachment = message.messageType === 'attachment';

      const letter = (message.senderLabel?.trim()?.[0] || 'P').toUpperCase();
      const avatarX = doc.page.margins.left;
      const avatarY = doc.y;
      const color = isSystem ? '#64748B' : this.avatarColor(message.senderLabel);

      doc.circle(avatarX + 10, avatarY + 10, 10).fill(color);
      doc
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(letter, avatarX + 6, avatarY + 5, { width: 10, align: 'center' });

      const contentX = avatarX + 28;
      const contentWidth = pageWidth - 28;

      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(isSystem ? 'System' : message.senderLabel, contentX, avatarY, {
          width: contentWidth * 0.65,
          continued: false,
        });

      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8)
        .text(this.formatTimestamp(message.sentAt), contentX + contentWidth * 0.65, avatarY, {
          width: contentWidth * 0.35,
          align: 'right',
        });

      doc.moveDown(0.15);
      doc.x = contentX;

      if (isAttachment) {
        const fileLabel =
          message.attachmentFileName ||
          message.body ||
          'Attachment shared in meeting';
        doc
          .fillColor('#1E293B')
          .font('Helvetica')
          .fontSize(10)
          .text(`📎 ${fileLabel}`, {
            width: contentWidth,
          });
        if (message.attachmentMimeType) {
          doc
            .fillColor('#64748B')
            .fontSize(8)
            .text(message.attachmentMimeType, { width: contentWidth });
        }
        doc
          .fillColor('#64748B')
          .fontSize(8)
          .text('Download available in the Taskio meeting room.', {
            width: contentWidth,
          });
      } else {
        doc
          .fillColor(isSystem ? '#64748B' : '#334155')
          .font(isSystem ? 'Helvetica-Oblique' : 'Helvetica')
          .fontSize(10)
          .text(message.body || '—', { width: contentWidth });
      }

      doc.moveDown(0.7);
    }
  }

  private renderLiveDoc(
    doc: PDFKit.PDFDocument,
    markdown: string,
    pageWidth: number,
  ) {
    const text = this.stripMarkdown(markdown);
    if (!text) {
      doc
        .fillColor('#64748B')
        .font('Helvetica-Oblique')
        .fontSize(11)
        .text('No live notes were captured for this meeting.');
      return;
    }

    const paragraphs = text.split(/\n{2,}/);
    for (const paragraph of paragraphs) {
      this.ensureSpace(doc, 40);
      doc
        .fillColor('#1E293B')
        .font('Helvetica')
        .fontSize(11)
        .text(paragraph.replace(/\n/g, ' ').trim(), {
          width: pageWidth,
          align: 'left',
          lineGap: 3,
        });
      doc.moveDown(0.55);
    }
  }

  private avatarColor(label: string): string {
    const palette = [
      '#2563EB',
      '#7C3AED',
      '#DB2777',
      '#059669',
      '#D97706',
      '#0891B2',
      '#4F46E5',
      '#DC2626',
    ];
    let hash = 0;
    for (const ch of label || 'P') {
      hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    }
    return palette[hash % palette.length];
  }
}
