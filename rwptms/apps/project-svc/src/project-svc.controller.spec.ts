import { Test, TestingModule } from '@nestjs/testing';
import { ProjectSvcController } from './project-svc.controller';
import { ProjectSvcService } from './project-svc.service';

describe('ProjectSvcController', () => {
  let projectSvcController: ProjectSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [ProjectSvcController],
      providers: [ProjectSvcService],
    }).compile();

    projectSvcController = app.get<ProjectSvcController>(ProjectSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(projectSvcController.getHello()).toBe('Hello World!');
    });
  });
});
