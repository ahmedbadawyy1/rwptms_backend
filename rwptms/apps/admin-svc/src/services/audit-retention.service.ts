import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from './audit.service';
import { DEFAULT_AUDIT_RETENTION_DAYS } from '@rwptms/shared';

@Injectable()
export class AuditRetentionService implements OnModuleInit {
  private readonly logger = new Logger(AuditRetentionService.name);

  constructor(private readonly auditService: AuditService) {}

  onModuleInit(): void {
    const intervalMs = 24 * 60 * 60 * 1000;
    const run = () => {
      void this.auditService
        .purgeExpired(DEFAULT_AUDIT_RETENTION_DAYS)
        .then((n) => {
          if (n > 0) {
            this.logger.log(`Purged ${n} audit log rows older than ${DEFAULT_AUDIT_RETENTION_DAYS} days`);
          }
        })
        .catch((err) =>
          this.logger.warn(`Audit retention purge failed: ${(err as Error).message}`),
        );
    };
    setTimeout(run, 60_000);
    setInterval(run, intervalMs);
  }
}
