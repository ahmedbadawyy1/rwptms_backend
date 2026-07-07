import { DataSource } from 'typeorm';
import { SupportTicket, SupportTicketMessage } from '../entities';

export default new DataSource({
  type: 'postgres',
  url:
    process.env.SUPPORT_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5457/rwptms_support',
  entities: [SupportTicket, SupportTicketMessage],
  migrations: [__dirname + '/migrations/*.{ts,js}'],
});
