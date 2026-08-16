export interface IcalEventInput {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  url?: string;
  startsAt: Date;
  endsAt: Date;
  organizerEmail?: string;
  organizerName?: string;
  method?: 'REQUEST' | 'CANCEL';
  /** iCal RRULE body without the `RRULE:` prefix, e.g. `FREQ=WEEKLY;INTERVAL=1;BYDAY=MO`. */
  rrule?: string;
}

function formatIcalDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeIcalText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

export function generateIcsEvent(input: IcalEventInput): string {
  const method = input.method ?? 'REQUEST';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RWPTMS//Meeting//EN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${input.uid}`,
    `DTSTAMP:${formatIcalDate(new Date())}`,
    `DTSTART:${formatIcalDate(input.startsAt)}`,
    `DTEND:${formatIcalDate(input.endsAt)}`,
    `SUMMARY:${escapeIcalText(input.title)}`,
  ];

  if (input.description) {
    lines.push(`DESCRIPTION:${escapeIcalText(input.description)}`);
  }
  if (input.location) {
    lines.push(`LOCATION:${escapeIcalText(input.location)}`);
  }
  if (input.url) {
    lines.push(`URL:${escapeIcalText(input.url)}`);
  }
  if (input.rrule) {
    lines.push(`RRULE:${input.rrule}`);
  }
  if (input.organizerEmail) {
    const cn = input.organizerName
      ? `;CN=${escapeIcalText(input.organizerName)}`
      : '';
    lines.push(`ORGANIZER${cn}:mailto:${input.organizerEmail}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}
