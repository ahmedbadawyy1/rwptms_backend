import { DataSource } from 'typeorm';
import { ComplianceJob } from '../entities';

export default new DataSource({
  type: 'postgres',
  url:
    process.env.COMPLIANCE_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5458/rwptms_compliance',
  entities: [ComplianceJob],
  migrations: [__dirname + '/migrations/*{.ts,.js}'],
});
