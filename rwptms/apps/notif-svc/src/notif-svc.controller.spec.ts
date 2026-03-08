import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';
import { NotifSvcController } from './notif-svc.controller';
import { NotificationService } from './services/notification.service';
import { EmailService } from './services/email.service';
import { WebhookService } from './services/webhook.service';

describe('NotifSvcController', () => {
  let controller: NotifSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [NotifSvcController],
      providers: [
        { provide: NotificationService, useValue: {} },
        { provide: EmailService, useValue: {} },
        { provide: WebhookService, useValue: {} },
        { provide: 'EVENT_CLIENT', useValue: { emit: () => {} } },
        { provide: 'USER_SERVICE', useValue: { send: () => of(null) } },
      ],
    }).compile();

    controller = app.get<NotifSvcController>(NotifSvcController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
